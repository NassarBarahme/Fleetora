import 'package:dio/dio.dart';
import 'package:fleetora_core/fleetora_core.dart';
import 'package:fleetora_driver/app/localization/locale_state.dart';
import 'package:fleetora_driver/core/session/driver_session.dart';
import 'package:fleetora_driver/features/location/location_source.dart';
import 'package:fleetora_driver/features/location/sharing_controller.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/fakes.dart';
import 'location_fakes.dart';

void main() {
  late FakeBackend backend;
  late SharingServer server;
  late SharingHarness harness;
  late ProviderContainer container;

  Future<SharingController> ready({
    Map<String, Object?>? identity,
    String locale = 'en',
  }) async {
    backend.on('GET /driver/auth/me', (_) => ok(identity ?? me()));
    container = testContainer(
      backend,
      MemoryTokens(Tokens.fromJson(tokenPair('1'))),
      overrides: harness.overrides,
    );
    addTearDown(container.dispose);
    container.read(localeProvider.notifier).set(Locale(locale));
    await container.read(sessionProvider.future);
    final controller = container.read(sharingProvider.notifier);
    await controller.restore();
    return controller;
  }

  SharingStatus status() => container.read(sharingProvider);
  List<String> sharingCalls() => [
    for (final p in backend.paths)
      if (p.contains('/driver/location')) p,
  ];

  setUp(() {
    backend = FakeBackend();
    server = SharingServer(backend)..install();
    harness = SharingHarness();
  });

  group('restore (OD-138)', () {
    test('no session: off with the server revision, nothing started', () async {
      server.revision = 3;
      await ready();
      expect(status().phase, SharingPhase.off);
      expect(status().revision, 3);
      expect(harness.source.listening, isFalse);
    });

    test(
      'a running session (app killed or reinstalled) resumes with its id',
      () async {
        server
          ..sharing = true
          ..sessionId = 'session-1'
          ..revision = 5;
        final controller = await ready();
        expect(status().phase, SharingPhase.on);
        expect(controller.holdsSession, isTrue);
        expect(harness.source.listening, isTrue);
        expect(
          harness.source.accessRequests,
          0,
          reason: 'no new consent prompt',
        );
        harness.source.emit(harness.fixNow());
        await pumpEventQueue();
        await controller.tick();
        expect(server.points.single['sessionId'], 'session-1');
        // Sequence continues above anything sent before (seconds since start + 1).
        expect(server.points.single['sequence'], 1);
      },
    );

    test(
      'a failed read is "unknown", not off, and offers nothing to start',
      () async {
        backend.on('GET /driver/location/sharing', (_) => refuse(503));
        await ready();
        expect(status().phase, SharingPhase.unknown);
        expect(status().messageKey, isNull);
      },
    );
  });

  group('start', () {
    test(
      'asks for access, then starts with consent and the current revision',
      () async {
        server.revision = 2;
        final controller = await ready();
        await controller.start();
        expect(harness.source.accessRequests, 1);
        final start = backend.calls.firstWhere(
          (c) => c.method == 'POST' && c.path == '/driver/location/sharing',
        );
        expect(jsonBody(start), {'consent': true, 'expectedRevision': 2});
        expect(status().phase, SharingPhase.on);
        expect(harness.source.notification?.title, 'Location sharing is on');
      },
    );

    test('the foreground notification is in the app language', () async {
      final controller = await ready(locale: 'ar');
      await controller.start();
      expect(harness.source.notification?.title, 'مشاركة الموقع مفعّلة');
    });

    for (final access in [
      LocationAccess.denied,
      LocationAccess.deniedForever,
      LocationAccess.serviceDisabled,
    ]) {
      test(
        'permission ${access.name}: nothing is sent and the reason is shown',
        () async {
          harness.source.access = access;
          final controller = await ready();
          await controller.start();
          expect(sharingCalls(), ['GET /driver/location/sharing']);
          expect(status().phase, SharingPhase.off);
          expect(status().access, access);
          expect(status().messageKey, 'sharing_access_${access.name}');
        },
      );
    }

    test('notifications refused: sharing still starts and says so', () async {
      harness.source.notifications = false;
      final controller = await ready();
      await controller.start();
      expect(status().phase, SharingPhase.on);
      expect(status().notificationsAllowed, isFalse);
    });

    test('a stale revision is re-read, never replayed', () async {
      final controller = await ready();
      server.revision = 7; // changed elsewhere after the read
      await controller.start();
      final starts = backend.paths.where(
        (p) => p == 'POST /driver/location/sharing',
      );
      expect(starts, hasLength(1));
      expect(status().phase, SharingPhase.off);
      expect(status().revision, 7);
      expect(status().messageKey, 'sharing_changed');
    });

    test('OD-118: a suspended driver cannot start', () async {
      final controller = await ready(identity: me(suspended: true));
      await controller.start();
      expect(backend.paths, isNot(contains('POST /driver/location/sharing')));
      expect(harness.source.accessRequests, 0);
    });
  });

  group('sending (fake clock and location)', () {
    test('first fix at once, then 10 s moving and 30 s stationary; stale fixes dropped', () async {
      final controller = await ready();
      await controller.start();
      final source = harness.source;
      source.emit(harness.fixNow(speed: 5));
      await pumpEventQueue();
      await controller.tick();
      expect(server.points, hasLength(1));

      harness.advance(const Duration(seconds: 9));
      source.emit(harness.fixNow(speed: 5, lat: 32.2220));
      await pumpEventQueue();
      await controller.tick();
      expect(server.points, hasLength(1), reason: '9 s while moving');
      harness.advance(const Duration(seconds: 1));
      await controller.tick();
      expect(server.points, hasLength(2), reason: '10 s while moving');

      // Stationary from here: 30 s.
      for (var s = 1; s <= 30; s++) {
        harness.advance(const Duration(seconds: 1));
        source.emit(harness.fixNow(speed: 0, lat: 32.2220));
        await pumpEventQueue();
        await controller.tick();
        expect(
          server.points,
          hasLength(s < 30 ? 2 : 3),
          reason: '$s s stationary',
        );
      }

      // No new fix for 11 s (e.g. back from the background): nothing old is sent.
      harness.advance(const Duration(seconds: 41));
      await controller.tick();
      expect(server.points, hasLength(3));
      final sequences = [for (final p in server.points) p['sequence']! as int];
      expect(sequences, orderedEquals([...sequences]..sort()));
      expect(sequences.toSet(), hasLength(3));
    });

    test(
      '429 waits for Retry-After; network failures drop the point',
      () async {
        final controller = await ready();
        await controller.start();
        var calls = 0;
        server.pointResponse = (_) {
          calls++;
          return calls == 1
              ? refuse(429, retryAfterSeconds: 2, code: 'RATE_LIMITED')
              : null;
        };
        harness.source.emit(harness.fixNow());
        await pumpEventQueue();
        await controller.tick();
        expect(calls, 1);
        harness.advance(const Duration(seconds: 1));
        harness.source.emit(harness.fixNow());
        await pumpEventQueue();
        await controller.tick();
        expect(calls, 1, reason: 'blocked by Retry-After');
        harness.advance(const Duration(seconds: 31));
        harness.source.emit(harness.fixNow());
        await pumpEventQueue();
        await controller.tick();
        expect(calls, 2);
        expect(server.points, hasLength(1));
      },
    );

    test(
      'OD-161 weak network: lost points are dropped, sharing stays on and calm, retries back off',
      () async {
        final controller = await ready();
        await controller.start();
        var attempts = 0;
        server.pointResponse = (_) {
          attempts++;
          throw DioException(
            requestOptions: RequestOptions(),
            type: DioExceptionType.connectionError,
          );
        };
        Future<void> tickWithFix(Duration after) async {
          harness.advance(after);
          harness.source.emit(harness.fixNow(speed: 5));
          await pumpEventQueue();
          await controller.tick();
        }

        await tickWithFix(Duration.zero);
        expect(attempts, 1, reason: 'one try, never retried by the client');
        expect(status().phase, SharingPhase.on);
        expect(status().messageKey, 'sharing_connectionLost');
        expect(controller.holdsSession, isTrue);
        // Moving cadence is 10 s, but the first loss backs off 15 s.
        await tickWithFix(const Duration(seconds: 10));
        expect(attempts, 1);
        await tickWithFix(const Duration(seconds: 6));
        expect(attempts, 2);
        // Second loss in a row: 30 s.
        await tickWithFix(const Duration(seconds: 20));
        expect(attempts, 2);
        await tickWithFix(const Duration(seconds: 11));
        expect(attempts, 3);
        expect(SharingController.backoffAfter(3), const Duration(seconds: 60));
        expect(SharingController.backoffAfter(9), const Duration(seconds: 120));
        // Back online: the next fresh fix is sent, nothing old is replayed.
        server.pointResponse = null;
        await tickWithFix(const Duration(seconds: 61));
        expect(server.points, hasLength(1));
        expect(status().messageKey, isNull);
        expect(status().phase, SharingPhase.on);
        expect(sharingCalls().where((p) => p.startsWith('DELETE')), isEmpty);
      },
    );

    test(
      'LOCATION_OUT_OF_ORDER drops the point and moves the sequence on',
      () async {
        final controller = await ready();
        await controller.start();
        server.pointResponse = (body) => body['sequence'] == 1
            ? refuse(409, code: 'LOCATION_OUT_OF_ORDER')
            : null;
        harness.source.emit(harness.fixNow());
        await pumpEventQueue();
        await controller.tick();
        harness.advance(const Duration(seconds: 30));
        harness.source.emit(harness.fixNow());
        await pumpEventQueue();
        await controller.tick();
        expect(server.points.single['sequence'], greaterThan(60));
      },
    );
  });

  group('automatic stop', () {
    Future<SharingController> sharingNow() async {
      final controller = await ready();
      await controller.start();
      expect(controller.holdsSession, isTrue);
      return controller;
    }

    void expectStopped(SharingController controller) {
      expect(controller.holdsSession, isFalse);
      expect(harness.source.cancelled, isTrue);
      expect(harness.timers.every((t) => !t.isActive), isTrue);
    }

    test('stop: DELETE with the session id, then ids cleared', () async {
      final controller = await sharingNow();
      await controller.stop();
      expect(
        backend.paths,
        contains('DELETE /driver/location/sharing/session-1'),
      );
      expectStopped(controller);
      expect(status().phase, SharingPhase.off);
      expect(status().revision, server.revision);
    });

    test('SHARING_NOT_ACTIVE from the server ends sharing here', () async {
      final controller = await sharingNow();
      server.sharing = false; // ended by staff (OD-139)
      harness.source.emit(harness.fixNow());
      await pumpEventQueue();
      await controller.tick();
      expectStopped(controller);
      expect(status().messageKey, 'sharing_endedServer');
    });

    test(
      'DRIVER_SUSPENDED on a point ends sharing and re-reads the account',
      () async {
        final controller = await sharingNow();
        server.pointResponse = (_) => refuse(403, code: 'DRIVER_SUSPENDED');
        final meReads = backend.paths
            .where((p) => p == 'GET /driver/auth/me')
            .length;
        harness.source.emit(harness.fixNow());
        await pumpEventQueue();
        await controller.tick();
        await pumpEventQueue();
        expectStopped(controller);
        expect(
          backend.paths.where((p) => p == 'GET /driver/auth/me').length,
          greaterThan(meReads),
        );
      },
    );

    for (final (label, change) in [
      ('suspended', me(suspended: true)),
      ('offboarded', me(offboarded: true)),
    ]) {
      test('the account becoming $label ends sharing here', () async {
        final controller = await sharingNow();
        server.sharing = false;
        backend.on('GET /driver/auth/me', (_) => ok(change));
        await container.read(sessionProvider.notifier).refreshIdentity();
        await pumpEventQueue();
        expectStopped(controller);
        expect(
          backend.paths,
          isNot(contains('DELETE /driver/location/sharing/session-1')),
        );
      });
    }

    test('the session ending (401 on refresh) ends sharing here', () async {
      final controller = await sharingNow();
      backend
        ..on('GET /driver/auth/me', (_) => refuse(401))
        ..on('POST /driver/auth/refresh', (_) => refuse(401));
      await container.read(sessionProvider.notifier).refreshIdentity();
      await pumpEventQueue();
      expectStopped(controller);
    });

    test('sign-out stops on the server first, then locally', () async {
      final controller = await sharingNow();
      await controller.stopForSignOut();
      expect(backend.paths.last, 'DELETE /driver/location/sharing/session-1');
      expectStopped(controller);
    });

    test(
      'a failed stop still stops sending here and lets the driver try again',
      () async {
        final controller = await sharingNow();
        backend.on(
          'DELETE /driver/location/sharing/session-1',
          (_) => refuse(503),
        );
        await controller.stop();
        expect(harness.source.cancelled, isTrue);
        expect(controller.holdsSession, isTrue, reason: 'needed to stop again');
        expect(status().messageKey, 'error_server');
        harness.source.emit(harness.fixNow());
        await controller.tick();
        expect(server.points, isEmpty);
      },
    );
  });
}
