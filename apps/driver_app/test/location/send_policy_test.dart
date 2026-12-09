import 'dart:io';

import 'package:fleetora_driver/features/location/location_api.dart';
import 'package:fleetora_driver/features/location/location_source.dart';
import 'package:fleetora_driver/features/location/send_policy.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:geolocator/geolocator.dart';

final t0 = DateTime.utc(2026, 12, 9, 10);
LocationFix fix(
  int secondsAfterT0, {
  double lat = 32.2211,
  double lon = 35.2544,
  double? speed = 0,
}) => LocationFix(
  latitude: lat,
  longitude: lon,
  capturedAt: t0.add(Duration(seconds: secondsAfterT0)),
  accuracy: 8,
  speed: speed,
  heading: 90,
);

void main() {
  const policy = SendPolicy();
  DateTime at(int s) => t0.add(Duration(seconds: s));

  group('cadence (OD-142, BR-129)', () {
    test('the first fresh fix goes at once', () {
      expect(
        policy.due(
          now: at(1),
          latest: fix(0),
          lastSent: null,
          lastSentAt: null,
        ),
        isNotNull,
      );
    });

    test('moving: every 10 s, not before', () {
      final sent = fix(0, speed: 5);
      for (final (s, due) in [(9, false), (10, true)]) {
        expect(
          policy.due(
            now: at(s),
            latest: fix(s, speed: 5, lat: 32.2221),
            lastSent: sent,
            lastSentAt: at(0),
          ),
          due ? isNotNull : isNull,
          reason: '$s s',
        );
      }
    });

    test('stationary: every 30 s, not before', () {
      final sent = fix(0);
      for (final (s, due) in [(10, false), (29, false), (30, true)]) {
        expect(
          policy.due(
            now: at(s),
            latest: fix(s),
            lastSent: sent,
            lastSentAt: at(0),
          ),
          due ? isNotNull : isNull,
          reason: '$s s',
        );
      }
    });

    test('moving is speed ≥ 1 m/s or ≥ 25 m from the last sent point', () {
      expect(policy.isMoving(fix(0, speed: 1), null), isTrue);
      expect(policy.isMoving(fix(0, speed: 0.9), null), isFalse);
      expect(policy.isMoving(fix(0, speed: null), null), isFalse);
      // ~0.0003° latitude ≈ 33 m.
      expect(policy.isMoving(fix(5, lat: 32.2214, speed: 0), fix(0)), isTrue);
      expect(policy.isMoving(fix(5, lat: 32.2212, speed: 0), fix(0)), isFalse);
    });

    test('never closer than the 2 s server minimum', () {
      expect(SendPolicy.serverMinimum, const Duration(seconds: 2));
      expect(
        SendPolicy.movingInterval >= SendPolicy.serverMinimum &&
            SendPolicy.stationaryInterval >= SendPolicy.serverMinimum,
        isTrue,
      );
      expect(
        policy.due(
          now: at(1),
          latest: fix(1, speed: 5),
          lastSent: fix(0, speed: 5),
          lastSentAt: at(0),
        ),
        isNull,
      );
    });

    test(
      'stale fixes are dropped (resume), the same fix is never sent twice',
      () {
        // A cached fix from 11 s ago on resume.
        expect(
          policy.due(
            now: at(11),
            latest: fix(0),
            lastSent: null,
            lastSentAt: null,
          ),
          isNull,
        );
        expect(
          policy.due(
            now: at(10),
            latest: fix(0),
            lastSent: null,
            lastSentAt: null,
          ),
          isNotNull,
        );
        final sent = fix(0);
        expect(
          policy.due(
            now: at(40),
            latest: sent,
            lastSent: sent,
            lastSentAt: at(0),
          ),
          isNull,
        );
      },
    );

    test('a 429 Retry-After blocks until it passes', () {
      expect(
        policy.due(
          now: at(4),
          latest: fix(4),
          lastSent: null,
          lastSentAt: null,
          blockedUntil: at(5),
        ),
        isNull,
      );
      expect(
        policy.due(
          now: at(5),
          latest: fix(5),
          lastSent: null,
          lastSentAt: null,
          blockedUntil: at(5),
        ),
        isNotNull,
      );
    });
  });

  group('sequence numbers', () {
    test('increase within a run and continue above it after a restart', () {
      var previous = 0;
      final sent = <int>[];
      for (final s in [0, 10, 20, 50]) {
        previous = policy.sequenceFor(at(s), t0, previous);
        sent.add(previous);
      }
      expect(sent, [1, 11, 21, 51]);
      // Process death: nothing stored; the next run starts from 0 again.
      expect(policy.sequenceFor(at(52), t0, 0), greaterThan(sent.last));
      // Two points inside one second still increase.
      expect(policy.sequenceFor(at(0), t0, 1), 2);
      // A device clock behind the server start never goes below 1.
      expect(policy.sequenceFor(at(-30), t0, 0), 1);
    });
  });

  group('wire body (DRIVER_API_V1 §3.4)', () {
    test(
      'only the telemetry keys, capturedAt in UTC with milliseconds and Z',
      () {
        final body = telemetryBody(
          'session-1',
          7,
          LocationFix(
            latitude: 32.2211,
            longitude: 35.2544,
            capturedAt: DateTime.utc(2026, 12, 9, 10, 0, 5, 7),
            accuracy: 8,
            speed: 4,
            heading: 90,
          ),
        );
        expect(body, {
          'sessionId': 'session-1',
          'sequence': 7,
          'latitude': 32.2211,
          'longitude': 35.2544,
          'capturedAt': '2026-12-09T10:00:05.007Z',
          'accuracy': 8.0,
          'speed': 4.0,
          'heading': 90.0,
        });
      },
    );

    test('unknown or out-of-range optional readings are omitted', () {
      final body = telemetryBody(
        's',
        1,
        LocationFix(
          latitude: 0,
          longitude: 0,
          capturedAt: t0,
          accuracy: 10001,
          speed: -1,
          heading: 360,
        ),
      );
      expect(body.keys, [
        'sessionId',
        'sequence',
        'latitude',
        'longitude',
        'capturedAt',
      ]);
    });

    test('server state parses strictly', () {
      final off = ServerSharingState.fromJson({
        'sharing': false,
        'revision': 3,
      });
      expect((off.sharing, off.revision, off.sessionId), (false, 3, null));
      final on = ServerSharingState.fromJson({
        'sharing': true,
        'sessionId': 'abc',
        'revision': 4,
        'startedAt': '2026-12-09T10:00:00.000Z',
      });
      expect((on.sessionId, on.startedAt), ('abc', t0));
      for (final bad in [
        <String, Object?>{'sharing': true, 'revision': 1},
        <String, Object?>{'sharing': 'yes', 'revision': 1},
        <String, Object?>{'sharing': false},
      ]) {
        expect(() => ServerSharingState.fromJson(bad), throwsA(anything));
      }
    });
  });

  group('Android setup', () {
    test(
      'battery-sane settings: GPS LocationManager, 5 s, ongoing notification',
      () {
        final settings = androidSharingSettings(
          const SharingNotificationText(title: 'Title', body: 'Body'),
        );
        expect(settings.forceLocationManager, isTrue);
        expect(settings.accuracy, LocationAccuracy.high);
        expect(settings.intervalDuration, const Duration(seconds: 5));
        final notification = settings.foregroundNotificationConfig!;
        expect(notification.notificationTitle, 'Title');
        expect(notification.notificationText, 'Body');
        expect(notification.setOngoing, isTrue);
        expect(notification.enableWakeLock, isFalse);
      },
    );

    test('manifest: foreground location service and notifications, no background location', () {
      final manifest = File('android/app/src/main/AndroidManifest.xml')
          .readAsStringSync();
      for (final permission in [
        'ACCESS_FINE_LOCATION',
        'ACCESS_COARSE_LOCATION',
        'FOREGROUND_SERVICE',
        'FOREGROUND_SERVICE_LOCATION',
        'POST_NOTIFICATIONS',
      ]) {
        expect(
          manifest,
          contains('android.permission.$permission"'),
          reason: permission,
        );
      }
      expect(manifest, isNot(contains('ACCESS_BACKGROUND_LOCATION"')));
    });
  });
}
