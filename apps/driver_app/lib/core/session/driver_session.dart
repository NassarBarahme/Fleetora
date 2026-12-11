import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../networking/resilience.dart';
import 'driver_identity.dart';
import 'return_place.dart';

/// DRIVER_API_V1 §3.1: driver auth endpoints; logout presents the refresh token.
const driverAuthPaths = AuthPaths(
  signIn: '/driver/auth/signin',
  refresh: '/driver/auth/refresh',
  logout: '/driver/auth/logout',
  logoutCredential: CredentialKind.refresh,
);

const driverMePath = '/driver/auth/me';

/// [url] as the API origin, or null when it is not allowed (OD-162): release
/// builds accept only https; debug keeps http for the local backend. Null
/// shows the configuration screen and no request is ever sent.
AppConfig? appConfigFrom(String url, {bool release = kReleaseMode}) {
  try {
    return AppConfig(url, release: release);
  } on FormatException {
    return null;
  }
}

/// `--dart-define=API_BASE_URL`; null when missing or not allowed (HTTP in release).
final appConfigProvider = Provider<AppConfig?>(
  (ref) => appConfigFrom(AppConfig.configuredUrl),
);

final clientProvider = Provider<ApiClient>((ref) {
  final config = ref.watch(appConfigProvider);
  if (config == null) throw StateError('API_BASE_URL is not configured');
  final client = ApiClient(
    config,
    DeviceTokenStore(config.apiBaseUrl),
    authPaths: driverAuthPaths,
    // OD-161: timeouts, reachability and GET-only retries.
    dio: driverDio(ref),
  );
  ref.onDispose(client.dispose);
  return client;
});

final sessionProvider =
    AsyncNotifierProvider<DriverSessionController, DriverIdentity?>(
      DriverSessionController.new,
    );

/// Whether the sign-in screen shows the OD-61 "session ended" notice.
final sessionNoticeProvider = NotifierProvider<SessionNotice, bool>(
  SessionNotice.new,
);

class SessionNotice extends Notifier<bool> {
  @override
  bool build() => false;
  void show() => state = true;
  void dismiss() => state = false;
}

class DriverSessionController extends SessionControllerBase<DriverIdentity> {
  @override
  ApiClient watchClient() => ref.watch(clientProvider);

  @override
  ApiClient readClient() => ref.read(clientProvider);

  @override
  Future<DriverIdentity> fetchIdentity(
    ApiClient client, {
    required bool replayed,
  }) async => DriverIdentity.fromJson(
    objectJson(await client.request(driverMePath, replayed: replayed)),
  );

  @override
  void onSessionEnded(SessionEndReason reason) {
    if (reason == SessionEndReason.expired) {
      ref.read(sessionNoticeProvider.notifier).show();
    }
  }

  /// Sends the phone as typed; the server normalizes it (DRIVER_API_V1 §1).
  Future<void> signInWithPhone(String phone, String password) async {
    await signIn({'phone': phone, 'password': password});
    if (ref.mounted) ref.read(sessionNoticeProvider.notifier).dismiss();
  }

  /// Ends the session on the server with the refresh token. The client always
  /// clears locally, so a refused or unreachable logout still signs out here.
  @override
  Future<void> logout() async {
    // OD-161: a chosen sign-out keeps no place to return to.
    ref.read(returnPlaceProvider).signingOut();
    try {
      await super.logout();
    } on ApiFailure {
      return;
    }
  }
}
