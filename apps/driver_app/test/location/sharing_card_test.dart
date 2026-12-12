import 'package:dio/dio.dart';
import 'package:fleetora_core/fleetora_core.dart';
import 'package:fleetora_driver/features/location/location_source.dart';
import 'package:fleetora_driver/features/location/sharing_controller.dart';
import 'package:fleetora_driver/features/tasks/data/tasks_repository.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/fakes.dart';
import '../support/ui.dart';
import '../support/task_fixtures.dart';
import 'location_fakes.dart';

void main() {
  late FakeBackend backend;
  late SharingServer server;
  late SharingHarness harness;

  setUp(() {
    backend = FakeBackend();
    server = SharingServer(backend)..install();
    harness = SharingHarness();
  });

  Future<void> open(
    WidgetTester tester, {
    Map<String, Object?>? identity,
    Locale locale = const Locale('en'),
  }) async {
    backend
      ..on('GET /driver/auth/me', (_) => ok(identity ?? me()))
      ..on('GET /driver/tasks', serveTasks([taskJson(1)]))
      ..on('POST /driver/auth/logout', (_) => ok({'loggedOut': true}));
    await pumpApp(
      tester,
      backend,
      MemoryTokens(Tokens.fromJson(tokenPair('1'))),
      locale: locale,
      overrides: harness.overrides,
    );
  }

  Future<void> tapKey(WidgetTester tester, String key) async {
    await tester.ensureVisible(find.byKey(Key(key)).first);
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(Key(key)).first);
    await tester.pumpAndSettle();
  }

  Future<void> openSheet(WidgetTester tester) async {
    await tester.tap(find.byKey(const Key('home.location')));
    await tester.pumpAndSettle();
  }

  Finder pill(String text) => find.descendant(
    of: find.byKey(const Key('home.location')),
    matching: find.text(text),
  );

  testWidgets(
    'Home pill says "Off"; its sheet starts sharing only after the consent '
    'screen',
    (tester) async {
      await open(tester);
      expect(pill('Off'), findsOneWidget);
      await openSheet(tester);
      expect(find.byKey(const Key('home.locationSheet')), findsOneWidget);
      // The full sentence and who sees it.
      expect(find.text('Your location is not being sent.'), findsOneWidget);
      expect(find.byKey(const Key('sharing.whoSees')), findsOneWidget);
      await tapKey(tester, 'sharing.start');
      for (final heading in [
        'What is collected',
        'When',
        'Who sees it',
        'How to stop',
        'Permissions',
      ]) {
        expect(find.text(heading), findsOneWidget, reason: heading);
      }
      // Cancel: nothing asked, nothing sent.
      await tapKey(tester, 'consent.cancel');
      expect(harness.source.accessRequests, 0);
      expect(backend.paths, isNot(contains('POST /driver/location/sharing')));

      await tapKey(tester, 'sharing.start');
      await tapKey(tester, 'consent.accept');
      expect(harness.source.accessRequests, 1);
      expect(backend.paths, contains('POST /driver/location/sharing'));
      expect(find.byKey(const Key('sharing.stop')), findsOneWidget);
      expect(pill('Live'), findsOneWidget);
    },
  );

  testWidgets('stop is reachable from the Home sheet and from Account', (
    tester,
  ) async {
    server
      ..sharing = true
      ..sessionId = 'session-1'
      ..revision = 1;
    await open(tester);
    expect(pill('Live'), findsOneWidget);
    await openSheet(tester);
    expect(
      find.text(
        'Your company admin sees your latest location while sharing is on.',
      ),
      findsOneWidget,
    );
    await tester.tapAt(const Offset(10, 10));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Account').last);
    await tester.pumpAndSettle();
    // Account: the title and an "On" badge, from the same state.
    expect(find.text('Location sharing'), findsOneWidget);
    expect(find.text('On'), findsOneWidget);
    await tapKey(tester, 'sharing.stop');
    expect(
      backend.paths,
      contains('DELETE /driver/location/sharing/session-1'),
    );
    expect(find.text('Off'), findsWidgets);
    expect(harness.source.cancelled, isTrue);
  });

  testWidgets('Log out stops sharing on the server before ending the session', (
    tester,
  ) async {
    server
      ..sharing = true
      ..sessionId = 'session-1'
      ..revision = 1;
    await open(tester);
    await signOutFromProfile(tester);
    final stop = backend.paths.indexOf(
      'DELETE /driver/location/sharing/session-1',
    );
    final logout = backend.paths.indexOf('POST /driver/auth/logout');
    expect(stop, greaterThanOrEqualTo(0));
    expect(logout, greaterThan(stop));
    expect(harness.source.cancelled, isTrue);
  });

  testWidgets('permission refused forever offers the app settings', (
    tester,
  ) async {
    harness.source.access = LocationAccess.deniedForever;
    await open(tester);
    await tester.tap(find.text('Account').last);
    await tester.pumpAndSettle();
    await tapKey(tester, 'sharing.start');
    await tapKey(tester, 'consent.accept');
    expect(
      find.text('Location access is blocked. Allow it in the app settings.'),
      findsOneWidget,
    );
    await tapKey(tester, 'sharing.settings');
    expect(harness.source.settingsOpened, [false]);
    expect(backend.paths, isNot(contains('POST /driver/location/sharing')));
  });

  testWidgets('location switched off opens the device location settings', (
    tester,
  ) async {
    harness.source.access = LocationAccess.serviceDisabled;
    await open(tester);
    await tester.tap(find.text('Account').last);
    await tester.pumpAndSettle();
    await tapKey(tester, 'sharing.start');
    await tapKey(tester, 'consent.accept');
    await tapKey(tester, 'sharing.settings');
    expect(harness.source.settingsOpened, [true]);
  });

  testWidgets(
    'OD-118: a suspended driver sees the read-only reason and no start',
    (tester) async {
      await open(tester, identity: me(suspended: true));
      expect(find.byKey(const Key('sharing.start')), findsNothing);
      await tester.tap(find.text('Account').last);
      await tester.pumpAndSettle();
      expect(
        find.text(
          'Your account is suspended, so you cannot start sharing your location.',
        ),
        findsOneWidget,
      );
      final start = tester.widget<FleetoraButton>(
        find.byKey(const Key('sharing.start')),
      );
      expect(start.onPressed, isNull);
    },
  );

  testWidgets('sample data hides sharing (no real session)', (tester) async {
    backend.on('GET /driver/auth/me', (_) => ok(me()));
    await pumpApp(
      tester,
      backend,
      MemoryTokens(Tokens.fromJson(tokenPair('1'))),
      tasksSource: TasksSource.mock,
      overrides: harness.overrides,
    );
    expect(find.byKey(const Key('sharing.card')), findsNothing);
    expect(find.byKey(const Key('home.location')), findsNothing);
    expect(backend.paths, isNot(contains('GET /driver/location/sharing')));
  });

  group('location pill on the Home header', () {
    Color dot(WidgetTester tester, String key) =>
        (tester.widget<Container>(find.byKey(Key(key))).decoration!
                as BoxDecoration)
            .color!;

    testWidgets('off: a grey dot and "Off"; 48dp to touch', (tester) async {
      await open(tester);
      expect(dot(tester, 'home.location.off'), FleetoraColors.navyMuted);
      expect(pill('Off'), findsOneWidget);
      final size = tester.getSize(find.byKey(const Key('home.location')));
      expect(size.height, greaterThanOrEqualTo(48));
    });

    testWidgets('on: a soft green dot and "Live", read with its meaning', (
      tester,
    ) async {
      final semantics = tester.ensureSemantics();
      server
        ..sharing = true
        ..sessionId = 'session-1'
        ..revision = 1;
      await open(tester);
      expect(dot(tester, 'home.location.on'), FleetoraColors.success.border);
      expect(
        tester.getSemantics(find.byKey(const Key('home.location'))).label,
        'Location sharing: Live',
      );
      semantics.dispose();
    });

    testWidgets('lost: a cloud-off icon; sharing stays on', (tester) async {
      server
        ..sharing = true
        ..sessionId = 'session-1'
        ..revision = 1;
      await open(tester);
      server.pointResponse = (_) => throw DioException(
        requestOptions: RequestOptions(),
        type: DioExceptionType.connectionError,
      );
      final container = ProviderScope.containerOf(
        tester.element(find.byKey(const Key('home.location'))),
      );
      await tester.runAsync(() async {
        harness.source.emit(harness.fixNow(speed: 5));
        await Future<void>.delayed(Duration.zero);
        await container.read(sharingProvider.notifier).tick();
      });
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('home.location.lost')), findsOneWidget);
      expect(pill('Live'), findsOneWidget);
      await openSheet(tester);
      expect(find.byKey(const Key('sharing.message')), findsOneWidget);
    });

    testWidgets('a suspended driver gets no start control', (tester) async {
      await open(tester, identity: me(suspended: true));
      expect(pill('Off'), findsOneWidget);
      await openSheet(tester);
      final start = tester.widget<FleetoraButton>(
        find.byKey(const Key('sharing.start')),
      );
      expect(start.onPressed, isNull);
    });
  });

  for (final code in ['en', 'ar']) {
    testWidgets(
      '$code at 360dp and 200% text: indicator, card and consent fit',
      (tester) async {
        tester.platformDispatcher.textScaleFactorTestValue = 2;
        addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
        tester.view.physicalSize = const Size(1080, 2400);
        tester.view.devicePixelRatio = 3;
        addTearDown(tester.view.reset);
        await open(tester, locale: Locale(code));
        expect(tester.takeException(), isNull);
        expect(pill(code == 'ar' ? 'متوقف' : 'Off'), findsOneWidget);
        await openSheet(tester);
        expect(tester.takeException(), isNull);
        if (code == 'ar') {
          expect(
            Directionality.of(
              tester.element(find.byKey(const Key('sharing.card'))),
            ),
            TextDirection.rtl,
          );
        }
        await tester.tapAt(const Offset(10, 10));
        await tester.pumpAndSettle();
        await tester.tap(find.byKey(const Key('shell.nav.3')));
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
        await tapKey(tester, 'sharing.start');
        expect(tester.takeException(), isNull);
        expect(
          find.text(
            code == 'ar' ? 'بدء مشاركة الموقع' : 'Start sharing location',
          ),
          findsOneWidget,
        );
      },
    );
  }
}
