import 'dart:async';
import 'dart:convert';

import 'package:dio/dio.dart' show ResponseBody;

import 'package:fleetora_driver/core/clock.dart';
import 'package:fleetora_driver/features/location/location_api.dart';
import 'package:fleetora_driver/features/location/location_source.dart';
import 'package:fleetora_driver/features/location/sharing_controller.dart';
import 'package:flutter_riverpod/misc.dart' show Override;

import '../support/fakes.dart';

/// A device location without a device: access answers and a fix stream the
/// test feeds by hand.
class FakeLocationSource implements LocationSource {
  LocationAccess access = LocationAccess.granted;
  bool notifications = true;
  int accessRequests = 0;
  final settingsOpened = <bool>[];
  StreamController<LocationFix>? _fixes;
  SharingNotificationText? notification;
  bool cancelled = false;

  bool get listening => _fixes != null && !cancelled;

  void emit(LocationFix fix) => _fixes!.add(fix);

  @override
  Future<LocationAccess> ensureAccess() async {
    accessRequests++;
    return access;
  }

  @override
  Future<bool> notificationsAllowed() async => notifications;

  @override
  Stream<LocationFix> fixes(SharingNotificationText text) {
    notification = text;
    cancelled = false;
    _fixes = StreamController<LocationFix>(onCancel: () => cancelled = true);
    return _fixes!.stream;
  }

  @override
  Future<void> openSettings({bool locationServices = false}) async =>
      settingsOpened.add(locationServices);
}

/// A periodic timer the test fires through the controller's [tick].
class ManualTimer implements Timer {
  bool active = true;
  @override
  void cancel() => active = false;
  @override
  bool get isActive => active;
  @override
  int get tick => 0;
}

class SharingHarness {
  SharingHarness() : now = DateTime.utc(2026, 12, 9, 10);
  final source = FakeLocationSource();
  final timers = <ManualTimer>[];
  DateTime now;

  List<Override> get overrides => [
    locationSourceProvider.overrideWithValue(source),
    clockProvider.overrideWithValue(() => now),
    sharingTimerProvider.overrideWithValue((_, _) {
      final timer = ManualTimer();
      timers.add(timer);
      return timer;
    }),
  ];

  void advance(Duration by) => now = now.add(by);

  LocationFix fixNow({double lat = 32.2211, double speed = 0}) => LocationFix(
    latitude: lat,
    longitude: 35.2544,
    capturedAt: now,
    accuracy: 8,
    speed: speed,
    heading: 90,
  );
}

Map<String, Object?> jsonBody(Call call) => switch (call.body) {
  final String text => jsonDecode(text) as Map<String, Object?>,
  final Map<String, Object?> map => map,
  _ => const {},
};

/// A server for §3.4 that keeps the sharing state like the backend does.
class SharingServer {
  SharingServer(this.backend);
  final FakeBackend backend;
  bool sharing = false;
  int revision = 0;
  String? sessionId;
  int sessions = 0;
  final startedAt = '2026-12-09T10:00:00.000Z';
  final points = <Map<String, Object?>>[];

  /// Answers for POST /driver/location; null accepts.
  ResponseBody? Function(Map<String, Object?> body)? pointResponse;

  Map<String, Object?> get state => sharing
      ? {
          'sharing': true,
          'sessionId': sessionId,
          'revision': revision,
          'startedAt': startedAt,
        }
      : {'sharing': false, 'revision': revision};

  void install() {
    backend
      ..on('GET /driver/location/sharing', (_) => ok(state))
      ..on('POST /driver/location/sharing', (call) {
        final body = jsonBody(call);
        if (body['consent'] != true) return refuse(400);
        if (body['expectedRevision'] != revision) {
          return refuse(409, code: 'REVISION_CONFLICT');
        }
        if (sharing) return refuse(409, code: 'SHARING_ALREADY_ACTIVE');
        sharing = true;
        revision++;
        sessionId = 'session-${++sessions}';
        return ok({
          'sessionId': sessionId,
          'revision': revision,
          'sharing': true,
        });
      })
      ..on('POST /driver/location', (call) {
        final body = jsonBody(call);
        final custom = pointResponse?.call(body);
        if (custom != null) return custom;
        if (!sharing || body['sessionId'] != sessionId) {
          return refuse(400, code: 'SHARING_NOT_ACTIVE');
        }
        points.add(body);
        revision++;
        return ok({'accepted': true});
      });
    for (var i = 1; i <= 5; i++) {
      backend.on('DELETE /driver/location/sharing/session-$i', (_) {
        if (sessionId != 'session-$i') {
          return refuse(400, code: 'SHARING_NOT_ACTIVE');
        }
        if (sharing) {
          sharing = false;
          revision++;
        }
        return ok({'revision': revision, 'sharing': false});
      });
    }
  }
}
