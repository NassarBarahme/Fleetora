import 'dart:async';

import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/localization/generated/app_localizations.dart';
import '../../app/localization/locale_state.dart';
import '../../core/clock.dart';
import '../../core/session/driver_identity.dart';
import '../../core/session/driver_session.dart';
import 'location_api.dart';
import 'location_source.dart';
import 'send_policy.dart';

enum SharingPhase {
  /// Not read from the server yet (or the read failed).
  unknown,
  off,
  starting,
  on,
  stopping,
}

/// What the sharing card shows. The session id never leaves this object.
class SharingStatus {
  const SharingStatus({
    this.phase = SharingPhase.unknown,
    this.revision,
    this.messageKey,
    this.retryAfterSeconds,
    this.access,
    this.notificationsAllowed = true,
  });
  final SharingPhase phase;
  final int? revision;

  /// Copy key of the last problem or automatic stop, if any.
  final String? messageKey;
  final int? retryAfterSeconds;

  /// The last refused permission, so the card can offer the settings.
  final LocationAccess? access;
  final bool notificationsAllowed;

  bool get sharing => phase == SharingPhase.on;
  bool get busy =>
      phase == SharingPhase.starting || phase == SharingPhase.stopping;
}

/// Timer factory, replaced in tests by a manual ticker.
typedef PeriodicTimer = Timer Function(Duration period, void Function() tick);
final sharingTimerProvider = Provider<PeriodicTimer>(
  (ref) =>
      (period, tick) => Timer.periodic(period, (_) => tick()),
);

final sharingProvider = NotifierProvider<SharingController, SharingStatus>(
  SharingController.new,
);

/// Driver location sharing (DRIVER_API_V1 §3.4; OD-118, OD-121, OD-137..OD-140,
/// OD-142). Explicit consent is collected by the UI before [start]. Points are
/// sent from a 1 s tick by [SendPolicy]; nothing is queued or replayed.
///
/// Sharing ends on this device when the driver stops, signs out, the session
/// ends, the account is suspended or offboarded, or the server says the
/// session is no longer active. The in-memory session id is then cleared.
class SharingController extends Notifier<SharingStatus> {
  static const _policy = SendPolicy();

  String? _sessionId;
  DateTime? _startedAt;
  int _sequence = 0;
  StreamSubscription<LocationFix>? _fixes;
  Timer? _timer;
  LocationFix? _latest;
  LocationFix? _lastSent;
  DateTime? _lastSentAt;
  DateTime? _blockedUntil;
  bool _sending = false;
  String? _identityId;

  /// Points in a row that could not reach the server (OD-161).
  int _lostInARow = 0;

  /// OD-161 backoff after points that could not be sent: 15 s, 30 s, 60 s,
  /// then every 120 s at most. The dropped points are never re-sent (OD-121);
  /// only the next fresh fix is tried, so a dead network costs no battery.
  static Duration backoffAfter(int lostInARow) =>
      Duration(seconds: (15 << (lostInARow - 1).clamp(0, 3)).clamp(15, 120));

  @override
  SharingStatus build() {
    ref.onDispose(_release);
    ref.listen(
      sessionProvider.select((session) => session.asData?.value),
      (_, identity) => _onIdentity(identity),
    );
    final identity = ref.read(sessionProvider).asData?.value;
    _identityId = identity?.id;
    if (_canRead(identity)) Future.microtask(restore);
    return const SharingStatus();
  }

  DateTime _now() => ref.read(clockProvider)().toUtc();

  bool _canRead(DriverIdentity? identity) =>
      identity != null && !identity.offboarded;

  /// OD-139: suspension, offboarding and the end of the session end sharing
  /// on the server; here only the local side is stopped.
  void _onIdentity(DriverIdentity? identity) {
    final changedDriver = identity?.id != _identityId;
    _identityId = identity?.id;
    if (identity == null || identity.offboarded || changedDriver) {
      _endLocally(
        identity == null ? null : 'sharing_endedAccount',
        phase: identity == null ? SharingPhase.unknown : SharingPhase.off,
      );
      if (identity != null && !identity.offboarded) unawaited(restore());
      return;
    }
    if (identity.suspended && _sessionId != null) {
      _endLocally('sharing_endedAccount');
      unawaited(restore());
    }
  }

  /// Reads the server state (OD-138) and resumes a running session, so an app
  /// that was killed or reinstalled continues or can stop.
  Future<void> restore() => _restoring ??= _restore().whenComplete(() {
    _restoring = null;
  });
  Future<void>? _restoring;

  Future<void> _restore() async {
    if (!ref.mounted || state.busy) return;
    final identity = ref.read(sessionProvider).asData?.value;
    if (!_canRead(identity)) return;
    try {
      final server = await ref.read(locationSharingApiProvider).state();
      if (!ref.mounted) return;
      // OD-118: a suspended driver never resumes sending (OD-139 ends it).
      if (!server.sharing || identity!.suspended) {
        if (_sessionId != null) _endLocally('sharing_endedServer');
        state = SharingStatus(
          phase: SharingPhase.off,
          revision: server.revision,
          messageKey: state.messageKey,
        );
        return;
      }
      if (_sessionId == server.sessionId && _fixes != null) {
        state = _with(phase: SharingPhase.on, revision: server.revision);
        return;
      }
      await _begin(server.sessionId!, server.startedAt!, server.revision);
    } on ApiFailure catch (failure) {
      if (!ref.mounted) return;
      if (failure.code == 'DRIVER_OFFBOARDED') {
        unawaited(ref.read(sessionProvider.notifier).refreshIdentity());
      }
      // A background read that failed: the state is unknown, not "off". The
      // card offers to check again; no start is offered without a revision.
      if (_sessionId == null) {
        state = SharingStatus(revision: state.revision);
      }
    }
  }

  /// Starts sharing after the driver's explicit consent on the consent screen.
  Future<void> start() async {
    if (state.busy || state.sharing) return;
    final identity = ref.read(sessionProvider).asData?.value;
    if (identity == null || identity.suspended || identity.offboarded) {
      state = _with(messageKey: 'error_driverSuspended');
      return;
    }
    state = _with(phase: SharingPhase.starting, clearMessage: true);
    final source = ref.read(locationSourceProvider);
    final access = await source.ensureAccess();
    if (!ref.mounted) return;
    if (access != LocationAccess.granted) {
      state = SharingStatus(
        phase: SharingPhase.off,
        revision: state.revision,
        access: access,
        messageKey: 'sharing_access_${access.name}',
      );
      return;
    }
    final api = ref.read(locationSharingApiProvider);
    try {
      final revision = state.revision ?? (await api.state()).revision;
      await api.start(expectedRevision: revision);
      // The server's start time anchors the sequence numbers (send_policy).
      final server = await api.state();
      if (!ref.mounted) return;
      if (!server.sharing) {
        state = _with(phase: SharingPhase.off, revision: server.revision);
        return;
      }
      await _begin(server.sessionId!, server.startedAt!, server.revision);
    } on ApiFailure catch (failure) {
      if (!ref.mounted) return;
      state = _with(phase: SharingPhase.off);
      _onFailure(failure);
      // A stale revision or a session started elsewhere: re-read, never replay.
      if (failure.code == 'REVISION_CONFLICT' ||
          failure.code == 'SHARING_ALREADY_ACTIVE') {
        await restore();
      }
    }
  }

  /// Stops sharing. Local sending stops at once, even if the server call fails.
  Future<void> stop() async {
    final sessionId = _sessionId;
    if (sessionId == null || state.busy) return;
    _stopSending();
    state = _with(phase: SharingPhase.stopping, clearMessage: true);
    try {
      await ref.read(locationSharingApiProvider).stop(sessionId);
      if (!ref.mounted) return;
      _endLocally(null);
      await restore();
    } on ApiFailure catch (failure) {
      if (!ref.mounted) return;
      if (failure.code == 'SHARING_NOT_ACTIVE') {
        _endLocally(null);
        await restore();
        return;
      }
      // Keep the id so the driver can try to stop again; nothing is sent.
      state = _with(phase: SharingPhase.on);
      _onFailure(failure);
    }
  }

  /// Before sign-out: best effort on the server, always locally.
  Future<void> stopForSignOut() async {
    final sessionId = _sessionId;
    _endLocally(null, phase: SharingPhase.unknown);
    if (sessionId == null) return;
    try {
      await ref.read(locationSharingApiProvider).stop(sessionId);
    } on ApiFailure {
      // The server ends it with the session (OD-139) or it goes offline in 45 s.
    }
  }

  Future<void> _begin(
    String sessionId,
    DateTime startedAt,
    int revision,
  ) async {
    _stopSending();
    _sessionId = sessionId;
    _startedAt = startedAt;
    _sequence = 0;
    _lastSent = null;
    _lastSentAt = null;
    _latest = null;
    _blockedUntil = null;
    final source = ref.read(locationSourceProvider);
    final locale = ref.read(localeProvider);
    final copy = lookupAppLocalizations(locale);
    final notificationsAllowed = await source.notificationsAllowed();
    if (!ref.mounted || _sessionId != sessionId) return;
    _fixes = source
        .fixes(
          SharingNotificationText(
            title: copy.text('sharing_notificationTitle'),
            body: copy.text('sharing_notificationBody'),
          ),
        )
        .listen(
          (fix) => _latest = fix,
          onError: (Object _) {
            // A lost fix stream ends sharing locally; the server sees no points.
            unawaited(stop());
          },
        );
    _timer = ref.read(sharingTimerProvider)(const Duration(seconds: 1), tick);
    state = SharingStatus(
      phase: SharingPhase.on,
      revision: revision,
      notificationsAllowed: notificationsAllowed,
    );
  }

  /// One cadence step; public for tests with a manual timer and fake clock.
  Future<void> tick() async {
    final sessionId = _sessionId;
    final startedAt = _startedAt;
    if (sessionId == null || startedAt == null || _fixes == null || _sending) {
      return;
    }
    final now = _now();
    final fix = _policy.due(
      now: now,
      latest: _latest,
      lastSent: _lastSent,
      lastSentAt: _lastSentAt,
      blockedUntil: _blockedUntil,
    );
    if (fix == null) return;
    final sequence = _policy.sequenceFor(now, startedAt, _sequence);
    _sending = true;
    _sequence = sequence;
    _lastSent = fix;
    _lastSentAt = now;
    try {
      await ref.read(locationSharingApiProvider).send(sessionId, sequence, fix);
      _lostInARow = 0;
      if (ref.mounted && state.messageKey != null && state.sharing) {
        state = _with(clearMessage: true);
      }
    } on ApiFailure catch (failure) {
      if (!ref.mounted || _sessionId != sessionId) return;
      switch (failure.code) {
        case 'SHARING_NOT_ACTIVE':
          _endLocally('sharing_endedServer');
          unawaited(restore());
        case 'DRIVER_SUSPENDED' || 'DRIVER_OFFBOARDED':
          _endLocally('sharing_endedAccount');
          unawaited(ref.read(sessionProvider.notifier).refreshIdentity());
        case 'LOCATION_OUT_OF_ORDER':
          // Dropped. Move past numbers a previous run may have used.
          _sequence += 60;
        default:
          if (failure.kind == FailureKind.rateLimited) {
            _blockedUntil = now.add(
              Duration(seconds: failure.retryAfterSeconds ?? 2),
            );
          } else if (failure.kind == FailureKind.network ||
              failure.kind == FailureKind.server) {
            // OD-161: a weak network never stops sharing. The point is
            // dropped; the card says so calmly; the next try backs off.
            _lostInARow++;
            _blockedUntil = now.add(backoffAfter(_lostInARow));
            if (state.messageKey != 'sharing_connectionLost') {
              state = _with(messageKey: 'sharing_connectionLost');
            }
          }
        // A refused point: dropped, never replayed.
      }
    } finally {
      _sending = false;
    }
  }

  void _onFailure(ApiFailure failure, {bool keepPhase = false}) {
    if (failure.code == 'DRIVER_SUSPENDED' ||
        failure.code == 'DRIVER_OFFBOARDED') {
      unawaited(ref.read(sessionProvider.notifier).refreshIdentity());
    }
    final key = switch (failure.code) {
      'SHARING_ALREADY_ACTIVE' => 'sharing_alreadyActive',
      'REVISION_CONFLICT' => 'sharing_changed',
      'SHARING_NOT_ACTIVE' => 'sharing_endedServer',
      'DRIVER_SUSPENDED' => 'error_driverSuspended',
      'DRIVER_OFFBOARDED' => 'error_driverOffboarded',
      _ => switch (failure.kind) {
        FailureKind.network => 'error_network',
        FailureKind.rateLimited =>
          failure.retryAfterSeconds == null
              ? 'error_rateLimitedLater'
              : 'error_rateLimited',
        FailureKind.unauthorized => 'sessionEnded',
        _ => 'error_server',
      },
    };
    state = _with(
      messageKey: key,
      retryAfterSeconds: failure.retryAfterSeconds,
    );
    if (!keepPhase && state.phase == SharingPhase.unknown) {
      state = _with(phase: SharingPhase.off);
    }
  }

  void _stopSending() {
    _timer?.cancel();
    _timer = null;
    unawaited(_fixes?.cancel());
    _fixes = null;
  }

  void _endLocally(
    String? messageKey, {
    SharingPhase phase = SharingPhase.off,
  }) {
    _stopSending();
    _sessionId = null;
    _startedAt = null;
    _sequence = 0;
    _latest = null;
    _lastSent = null;
    _lastSentAt = null;
    _blockedUntil = null;
    _lostInARow = 0;
    if (ref.mounted) {
      state = SharingStatus(
        phase: phase,
        revision: phase == SharingPhase.unknown ? null : state.revision,
        messageKey: messageKey,
      );
    }
  }

  void _release() {
    _stopSending();
    _sessionId = null;
  }

  SharingStatus _with({
    SharingPhase? phase,
    int? revision,
    String? messageKey,
    int? retryAfterSeconds,
    bool clearMessage = false,
  }) => SharingStatus(
    phase: phase ?? state.phase,
    revision: revision ?? state.revision,
    messageKey: clearMessage ? null : (messageKey ?? state.messageKey),
    retryAfterSeconds: clearMessage
        ? null
        : (retryAfterSeconds ?? state.retryAfterSeconds),
    access: state.access,
    notificationsAllowed: state.notificationsAllowed,
  );

  /// True while a session id is held in memory (tests check it is cleared).
  bool get holdsSession => _sessionId != null;
}
