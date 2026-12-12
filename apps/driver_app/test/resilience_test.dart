import 'dart:math';

import 'package:dio/dio.dart';
import 'package:fleetora_core/fleetora_core.dart';
import 'package:fleetora_driver/core/networking/resilience.dart';
import 'package:fleetora_driver/core/session/driver_session.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/fakes.dart';
import 'support/ui.dart';
import 'support/task_fixtures.dart';
import 'tasks/task_actions_test.dart' show confirmDialog, detail;
import 'tasks/task_details_test.dart' show openDetails, overrides;

const _parcel = '/driver/parcels/p-0007';

DioException _dio(DioExceptionType type) =>
    DioException(requestOptions: RequestOptions(), type: type);

int _count(FakeBackend backend, String route) =>
    backend.paths.where((p) => p == route).length;

void main() {
  group('OD-161 GET retries (at most two, backoff with jitter)', () {
    late FakeBackend backend;
    late List<Duration> waits;
    late ApiClient client;

    setUp(() {
      backend = FakeBackend();
      waits = [];
      final container = testContainer(
        backend,
        MemoryTokens(Tokens.fromJson(tokenPair('1'))),
        wait: (Duration d) async => waits.add(d),
      );
      addTearDown(container.dispose);
      client = container.read(clientProvider);
    });

    test('backoff is 0.5 s then 1 s, each plus up to 250 ms of jitter', () {
      for (final seed in [1, 2, 3]) {
        final random = Random(seed);
        final first = backoffFor(0, random).inMilliseconds;
        final second = backoffFor(1, random).inMilliseconds;
        expect(first, inInclusiveRange(500, 749));
        expect(second, inInclusiveRange(1000, 1249));
      }
    });

    for (final type in [
      DioExceptionType.connectionError,
      DioExceptionType.connectionTimeout,
      DioExceptionType.receiveTimeout,
    ]) {
      test('${type.name}: three tries in all, then a network failure', () async {
        backend.on('GET $_parcel', (_) => throw _dio(type));
        await expectLater(
          client.request(_parcel),
          throwsA(isA<ApiFailure>().having((f) => f.kind, 'kind', FailureKind.network)),
        );
        expect(_count(backend, 'GET $_parcel'), 3);
        expect(waits, hasLength(2));
        expect(waits[0].inMilliseconds, inInclusiveRange(500, 749));
        expect(waits[1].inMilliseconds, inInclusiveRange(1000, 1249));
      });
    }

    test('5xx is retried and a later success is returned', () async {
      var calls = 0;
      backend.on('GET $_parcel', (_) => ++calls == 1 ? refuse(503) : ok(detail('ASSIGNED')));
      final data = objectJson(await client.request(_parcel));
      expect(data['status'], 'ASSIGNED');
      expect(calls, 2);
    });

    test('5xx three times: a server failure after three tries', () async {
      backend.on('GET $_parcel', (_) => refuse(502));
      await expectLater(
        client.request(_parcel),
        throwsA(isA<ApiFailure>().having((f) => f.kind, 'kind', FailureKind.server)),
      );
      expect(_count(backend, 'GET $_parcel'), 3);
    });

    test('429 waits exactly Retry-After (up to 10 s) before the retry', () async {
      var calls = 0;
      backend.on(
        'GET $_parcel',
        (_) => ++calls == 1
            ? refuse(429, headers: {'retry-after': ['3']})
            : ok(detail('ASSIGNED')),
      );
      await client.request(_parcel);
      expect(calls, 2);
      expect(waits, [const Duration(seconds: 3)]);
    });

    test('429 with a long Retry-After is not retried; the seconds reach the UI', () async {
      backend.on('GET $_parcel', (_) => refuse(429, retryAfterSeconds: 60));
      await expectLater(
        client.request(_parcel),
        throwsA(isA<ApiFailure>().having((f) => f.retryAfterSeconds, 'retryAfter', 60)),
      );
      expect(_count(backend, 'GET $_parcel'), 1);
      expect(waits, isEmpty);
    });

    test('4xx answers are final and never retried', () async {
      for (final status in [400, 403, 404, 409]) {
        backend.on('GET $_parcel', (_) => refuse(status));
        final before = _count(backend, 'GET $_parcel');
        await expectLater(client.request(_parcel), throwsA(isA<ApiFailure>()));
        expect(_count(backend, 'GET $_parcel'), before + 1, reason: '$status');
      }
    });

    test('timeouts: connect 10 s, receive 20 s, send 20 s', () async {
      backend.on('GET $_parcel', (_) => ok(detail('ASSIGNED')));
      backend.on('POST $_parcel/start-delivery', (_) => ok(detail('OUT_FOR_DELIVERY')));
      await client.request(_parcel);
      await client.request('$_parcel/start-delivery', method: 'POST', data: {'revision': 1});
      for (final call in backend.calls) {
        expect(call.options?.connectTimeout, const Duration(seconds: 10));
        expect(call.options?.receiveTimeout, const Duration(seconds: 20));
      }
      expect(backend.calls.last.options?.sendTimeout, const Duration(seconds: 20));
    });

    // Every driver write: the user decides; the client never sends it twice.
    for (final (method, path) in [
      ('POST', '$_parcel/start-delivery'),
      ('POST', '$_parcel/delivered'),
      ('POST', '$_parcel/failed'),
      ('POST', '/driver/location/sharing'),
      ('DELETE', '/driver/location/sharing/session-1'),
      ('POST', '/driver/location'),
    ]) {
      for (final (name, respond) in <(String, Responder)>[
        ('connection error', (_) => throw _dio(DioExceptionType.connectionError)),
        ('receive timeout', (_) => throw _dio(DioExceptionType.receiveTimeout)),
        ('503', (_) => refuse(503)),
        ('429 Retry-After 1', (_) => refuse(429, retryAfterSeconds: 1)),
      ]) {
        test('$method $path is never retried after a $name', () async {
          backend.on('$method $path', respond);
          await expectLater(
            client.request(path, method: method, data: {'revision': 1}),
            throwsA(isA<ApiFailure>()),
          );
          expect(_count(backend, '$method $path'), 1);
          expect(waits, isEmpty);
        });
      }
    }
  });

  group('OD-161 connection state from real requests', () {
    testWidgets('debounced: offline only after 2 s without an answer; an answer clears it at once', (tester) async {
      final container = ProviderContainer(
        overrides: [connectivityDelayProvider.overrideWithValue(const Duration(seconds: 2))],
      );
      addTearDown(container.dispose);
      final connectivity = container.read(connectivityProvider.notifier);
      SyncStatus status() => container.read(connectivityProvider);

      connectivity.unreachable();
      await tester.pump(const Duration(milliseconds: 1500));
      connectivity.unreachable();
      expect(status(), SyncStatus.online, reason: 'no flicker');
      await tester.pump(const Duration(milliseconds: 600));
      expect(status(), SyncStatus.offline);
      connectivity.reachable();
      expect(status(), SyncStatus.online);

      // A failure answered within the delay never shows.
      connectivity.unreachable();
      await tester.pump(const Duration(milliseconds: 500));
      connectivity.reachable();
      await tester.pump(const Duration(seconds: 3));
      expect(status(), SyncStatus.online);
    });

    test('connection errors and timeouts mark it unreachable; any answer, also a 5xx, reachable', () async {
      final backend = FakeBackend();
      final container = testContainer(backend, MemoryTokens(Tokens.fromJson(tokenPair('1'))));
      addTearDown(container.dispose);
      final client = container.read(clientProvider);
      SyncStatus status() => container.read(connectivityProvider);
      Future<void> settle() => Future<void>.delayed(const Duration(milliseconds: 5));

      for (final type in [DioExceptionType.connectionError, DioExceptionType.receiveTimeout]) {
        backend.on('GET $_parcel', (_) => throw _dio(type));
        await expectLater(client.request(_parcel), throwsA(isA<ApiFailure>()));
        await settle();
        expect(status(), SyncStatus.offline, reason: type.name);
        backend.on('GET $_parcel', (_) => refuse(503));
        await expectLater(client.request(_parcel), throwsA(isA<ApiFailure>()));
        expect(status(), SyncStatus.online, reason: 'a 5xx is an answer');
      }
      // A failed POST is reported too, and a later answer clears it.
      backend.on('POST $_parcel/delivered', (_) => throw _dio(DioExceptionType.connectionError));
      await expectLater(client.request('$_parcel/delivered', method: 'POST', data: {'revision': 1}), throwsA(isA<ApiFailure>()));
      await settle();
      expect(status(), SyncStatus.offline);
      backend.on('GET $_parcel', (_) => ok(detail('ASSIGNED')));
      await client.request(_parcel);
      expect(status(), SyncStatus.online);
    });
  });

  group('OD-161 banner in the app shell', () {
    late FakeBackend backend;
    setUp(() => backend = FakeBackend());

    Future<void> offlineTasks(WidgetTester tester, {Locale locale = const Locale('en')}) async {
      backend
        ..on('GET /driver/auth/me', (_) => ok(me()))
        ..on('GET /driver/tasks', (_) => throw _dio(DioExceptionType.connectionError));
      await pumpApp(
        tester,
        backend,
        MemoryTokens(Tokens.fromJson(tokenPair('1'))),
        locale: locale,
        overrides: overrides,
      );
      await openTasksTab(tester);
    }

    testWidgets('offline then recovery: the slim message, cleared after the reload', (tester) async {
      final semantics = tester.ensureSemantics();
      await offlineTasks(tester);
      const text = 'No connection. Showing what was loaded last.';
      expect(find.text(text), findsOneWidget);
      expect(
        tester.getSemantics(find.byKey(const Key('connectionBanner'))),
        isSemantics(isLiveRegion: true),
      );
      // The list says the same in its own error state, with its own retry.
      expect(find.textContaining('Cannot reach the server.'), findsOneWidget);
      backend.on('GET /driver/tasks', serveTasks([taskJson(7)]));
      await tester.tap(find.text('Try again').last);
      await tester.pumpAndSettle();
      expect(find.text(text), findsNothing);
      expect(find.byKey(const ValueKey('task.p-0007')), findsOneWidget);
      semantics.dispose();
    });

    for (final code in ['en', 'ar']) {
      testWidgets('$code at 360dp and 130% text: the slim message fits under the header, in the locale direction', (tester) async {
        tester.platformDispatcher.textScaleFactorTestValue = 1.3;
        addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
        tester.view.physicalSize = const Size(1080, 2400);
        tester.view.devicePixelRatio = 3;
        addTearDown(tester.view.reset);
        await offlineTasks(tester, locale: Locale(code));
        expect(tester.takeException(), isNull);
        final banner = find.byKey(const Key('connectionBanner'));
        expect(banner, findsOneWidget);
        expect(
          Directionality.of(tester.element(banner)),
          code == 'ar' ? TextDirection.rtl : TextDirection.ltr,
        );
        // Under the header, at least 32dp, no button of its own (pull to
        // refresh and the screen's Try again re-read the data).
        expect(
          tester.getTopLeft(banner).dy,
          greaterThan(tester.getBottomLeft(find.byType(AppBar).first).dy - 1),
        );
        expect(tester.getSize(banner).height, greaterThanOrEqualTo(32));
        expect(find.descendant(of: banner, matching: find.byType(TextButton)), findsNothing);
      });
    }
  });

  group('OD-161 error states', () {
    late FakeBackend backend;
    setUp(() => backend = FakeBackend());

    testWidgets('Tasks: a 5xx shows a short message and Retry, never the server text', (tester) async {
      backend
        ..on('GET /driver/auth/me', (_) => ok(me()))
        ..on('GET /driver/tasks', (_) => refuse(503));
      await pumpApp(tester, backend, MemoryTokens(Tokens.fromJson(tokenPair('1'))), overrides: overrides);
      expect(find.text('Something went wrong on the server. Try again.'), findsOneWidget);
      expect(find.widgetWithText(FleetoraButton, 'Try again'), findsOneWidget);
      expect(find.textContaining('Server message'), findsNothing);
      // A 5xx is not "offline".
      expect(find.byKey(const Key('connectionBanner')), findsNothing);
    });

    testWidgets('Task details: a 5xx shows a short message and Retry that reloads', (tester) async {
      backend
        ..on('GET /driver/auth/me', (_) => ok(me()))
        ..on('GET /driver/tasks', serveTasks([taskJson(7)]))
        ..on('GET $_parcel', (_) => refuse(500));
      await pumpApp(tester, backend, MemoryTokens(Tokens.fromJson(tokenPair('1'))), overrides: overrides);
      await openTasksTab(tester);
      await tester.tap(find.byKey(const ValueKey('task.p-0007')));
      await tester.pumpAndSettle();
      expect(find.text('Something went wrong on the server. Try again.'), findsOneWidget);
      expect(find.textContaining('Server message'), findsNothing);
      // Three tries in all (OD-161), then the error state.
      expect(_count(backend, 'GET $_parcel'), 3);
      backend.on('GET $_parcel', (_) => ok(detail('ASSIGNED')));
      await tester.tap(find.widgetWithText(FleetoraButton, 'Try again'));
      await tester.pumpAndSettle();
      expect(find.text('Start delivery'), findsOneWidget);
    });
  });

  group('OD-161 app lifecycle and session', () {
    late FakeBackend backend;
    setUp(() => backend = FakeBackend());

    testWidgets('back from the background the open parcel is reloaded from the server', (tester) async {
      await openDetails(tester, backend, detail('ASSIGNED'));
      final reads = _count(backend, 'GET $_parcel');
      backend.on('GET $_parcel', (_) => ok(detail('OUT_FOR_DELIVERY', revision: 2)));
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
      await tester.pump();
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.pumpAndSettle();
      expect(_count(backend, 'GET $_parcel'), greaterThan(reads));
      // The revision on screen is the server's: the new status's action shows.
      expect(find.text('Confirm delivery'), findsOneWidget);
    });

    testWidgets('401 during an action: sent once, session ended, and after sign-in back on the parcel', (tester) async {
      await openDetails(tester, backend, detail('ASSIGNED'));
      backend
        ..on('POST $_parcel/start-delivery', (_) => refuse(401))
        ..on('POST /driver/auth/signin', (_) => ok(tokenPair('2')));
      await tester.tap(find.text('Start delivery'));
      await tester.pumpAndSettle();
      await confirmDialog(tester, 'Start delivery');
      expect(_count(backend, 'POST $_parcel/start-delivery'), 1);
      expect(_count(backend, 'POST /driver/auth/refresh'), 0);
      expect(find.text('Your session ended, please sign in again'), findsOneWidget);

      await tester.enterText(find.widgetWithText(TextField, 'Phone number'), '0599100202');
      await tester.enterText(find.widgetWithText(TextField, 'Password'), 'Secret123');
      await tester.tap(find.widgetWithText(FleetoraButton, 'Sign in'));
      await tester.pumpAndSettle();
      expect(find.text('Parcel details'), findsOneWidget);
      expect(find.text('Start delivery'), findsOneWidget);
      // Never replayed after the new sign-in either.
      expect(_count(backend, 'POST $_parcel/start-delivery'), 1);
    });

    testWidgets('after a sign-out, the next sign-in starts on Home', (tester) async {
      await openDetails(tester, backend, detail('ASSIGNED'));
      backend
        ..on('POST /driver/auth/logout', (_) => ok({'loggedOut': true}))
        ..on('POST /driver/auth/signin', (_) => ok(tokenPair('2')));
      await signOutFromProfile(tester);
      expect(find.text('Your session ended, please sign in again'), findsNothing);
      await tester.enterText(find.widgetWithText(TextField, 'Phone number'), '0599100202');
      await tester.enterText(find.widgetWithText(TextField, 'Password'), 'Secret123');
      await tester.tap(find.widgetWithText(FleetoraButton, 'Sign in'));
      await tester.pumpAndSettle();
      expect(find.text('Parcel details'), findsNothing);
      expect(find.byKey(const Key('home.greeting')), findsOneWidget);
    });
  });
}
