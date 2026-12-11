import 'package:fleetora_core/fleetora_core.dart';
import 'package:fleetora_driver/features/location/location_source.dart';
import 'package:fleetora_driver/features/tasks/data/tasks_repository.dart';
import 'package:flutter/material.dart';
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

  testWidgets(
    'Tasks shows "off" with a start control; start needs the consent screen first',
    (tester) async {
      await open(tester);
      // The strip under the app bar (OD-166).
      expect(find.text('Location sharing off'), findsOneWidget);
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
      expect(find.text('Location sharing on'), findsOneWidget);
      expect(find.byKey(const Key('sharing.stop')), findsOneWidget);
    },
  );

  testWidgets('stop is reachable from Tasks and from Profile', (tester) async {
    server
      ..sharing = true
      ..sessionId = 'session-1'
      ..revision = 1;
    await open(tester);
    expect(find.text('Location sharing on'), findsOneWidget);
    await tester.tap(find.text('Profile').last);
    await tester.pumpAndSettle();
    // Profile: the title and an "On" badge, from the same state.
    expect(find.text('Location sharing'), findsOneWidget);
    expect(find.text('On'), findsOneWidget);
    await tapKey(tester, 'sharing.stop');
    expect(
      backend.paths,
      contains('DELETE /driver/location/sharing/session-1'),
    );
    expect(find.text('Off'), findsOneWidget);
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
    await tester.tap(find.text('Profile').last);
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
    await tester.tap(find.text('Profile').last);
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
      await tester.tap(find.text('Profile').last);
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
    expect(backend.paths, isNot(contains('GET /driver/location/sharing')));
  });

  group('OD-166 location strip under the app bar', () {
    BoxDecoration stripBox(WidgetTester tester) =>
        tester
                .widget<Container>(
                  find
                      .descendant(
                        of: find.byKey(const Key('sharing.card')),
                        matching: find.byType(Container),
                      )
                      .first,
                )
                .decoration!
            as BoxDecoration;

    testWidgets('off: neutral tint, an outlined dot and "Turn on"', (
      tester,
    ) async {
      await open(tester);
      expect(stripBox(tester).color, FleetoraColors.neutral.background);
      expect(find.text('Turn on'), findsOneWidget);
      expect(
        tester.getSize(find.byKey(const Key('sharing.card'))).height,
        greaterThanOrEqualTo(40),
      );
    });

    testWidgets('on: soft green tint, a filled dot and "Stop"', (tester) async {
      server
        ..sharing = true
        ..sessionId = 'session-1'
        ..revision = 1;
      await open(tester);
      expect(stripBox(tester).color, FleetoraColors.success.background);
      final dot = tester.widget<Container>(
        find.byKey(const Key('sharing.dot')),
      );
      expect(
        (dot.decoration! as BoxDecoration).color,
        FleetoraColors.success.foreground,
      );
      expect(find.text('Stop'), findsOneWidget);
      // Named by the full action for TalkBack.
      expect(find.bySemanticsLabel('Stop sharing location'), findsOneWidget);
    });

    testWidgets('a suspended driver gets no start control', (tester) async {
      await open(tester, identity: me(suspended: true));
      expect(find.text('Location sharing off'), findsOneWidget);
      expect(find.byKey(const Key('sharing.start')), findsNothing);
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
        expect(
          find.text(
            code == 'ar' ? 'مشاركة الموقع متوقفة' : 'Location sharing off',
          ),
          findsOneWidget,
        );
        if (code == 'ar') {
          expect(
            Directionality.of(
              tester.element(find.byKey(const Key('sharing.card'))),
            ),
            TextDirection.rtl,
          );
        }
        await tester.tap(find.byKey(const Key('shell.nav.1')));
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
