import 'dart:async';

import 'package:fleetora_core/fleetora_core.dart';
import 'package:fleetora_driver/features/app_config/app_config.dart';
import 'package:fleetora_driver/features/app_config/semver.dart';
import 'package:fleetora_driver/features/app_config/update_required_page.dart';
import 'package:fleetora_driver/features/tasks/task_details_page.dart'
    show pinMapBuilderProvider;
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/a11y_walk.dart';
import '../support/fakes.dart';
import '../support/ui.dart';
import '../support/history_fixtures.dart';
import '../support/task_fixtures.dart';

int configReads(FakeBackend backend) =>
    backend.paths.where((p) => p == 'GET $appConfigPath').length;

final gate = find.byKey(const Key('update.gate'));

void main() {
  group('semantic versions (OD-177)', () {
    test('numbers compare as numbers; build metadata is ignored', () {
      expect(compareSemver('1.10.0', '1.9.0'), 1);
      expect(compareSemver('1.9.0', '1.10.0'), -1);
      expect(compareSemver('2.0.0', '10.0.0'), -1);
      expect(compareSemver('1.2.3+45', '1.2.3+46'), 0);
      expect(compareSemver('1.2.3', '1.2.3+7'), 0);
    });

    test('a pre-release sorts before its release', () {
      expect(compareSemver('1.2.0-rc.1', '1.2.0'), -1);
      expect(compareSemver('1.2.0-rc.2', '1.2.0-rc.10'), -1);
      expect(compareSemver('1.2.0-alpha', '1.2.0-1'), 1);
    });

    test('anything that is not a semantic version never blocks', () {
      expect(compareSemver('1.2', '1.2.0'), isNull);
      expect(compareSemver('v1.2.0', '1.2.0'), isNull);
      expect(isBelowMinimum('1.2', '9.0.0'), isFalse);
      expect(isBelowMinimum(null, '9.0.0'), isFalse);
      expect(isBelowMinimum('0.1.0', null), isFalse);
      expect(isBelowMinimum('0.1.0', '0.2.0'), isTrue);
      expect(isBelowMinimum('0.1.0', '0.1.0'), isFalse);
      expect(isBelowMinimum('0.2.0', '0.1.0'), isFalse);
    });
  });

  group('update gate (installed 0.1.0)', () {
    late FakeBackend backend;
    setUp(() => backend = FakeBackend());

    for (final (min, blocked) in [
      ('0.2.0', true),
      ('0.1.0', false),
      ('0.0.9', false),
      (null, false),
    ]) {
      testWidgets('minimum $min → ${blocked ? 'blocked' : 'open'}', (
        tester,
      ) async {
        serveDriver(backend, config: appConfigJson(androidMin: min));
        await pumpDriver(tester, backend);
        expect(gate, blocked ? findsOneWidget : findsNothing);
        expect(
          find.byKey(const Key('shell.nav')),
          blocked ? findsNothing : findsOneWidget,
        );
        if (blocked) {
          expect(find.text('App update required'), findsOneWidget);
          expect(
            tester.widget<Text>(find.byKey(const Key('update.installed'))).data,
            '0.1.0',
          );
          expect(
            tester.widget<Text>(find.byKey(const Key('update.required'))).data,
            '0.2.0',
          );
          // No store link exists yet: no button.
          expect(find.byKey(const Key('update.store')), findsNothing);
        }
      });
    }

    testWidgets('cannot be dismissed with Back', (tester) async {
      serveDriver(backend, config: appConfigJson(androidMin: '1.0.0'));
      await pumpDriver(tester, backend);
      expect(gate, findsOneWidget);
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      expect(gate, findsOneWidget);
    });

    testWidgets('fails open: a refused config read never blocks', (
      tester,
    ) async {
      serveDriver(backend);
      backend.on('GET $appConfigPath', (_) => refuse(503));
      await pumpDriver(tester, backend);
      expect(gate, findsNothing);
      expect(find.byKey(const Key('shell.nav')), findsOneWidget);
    });

    testWidgets('fails open: a config read that times out never blocks', (
      tester,
    ) async {
      final never = Completer<void>();
      serveDriver(backend);
      backend.on(
        'GET $appConfigPath',
        held(never, () => ok(appConfigJson(androidMin: '9.0.0'))),
      );
      await pumpDriver(tester, backend);
      await tester.pump(appConfigTimeout + const Duration(seconds: 1));
      await tester.pumpAndSettle();
      expect(gate, findsNothing);
      expect(find.byKey(const Key('shell.nav')), findsOneWidget);
      never.complete();
      await tester.pumpAndSettle();
      // The late answer is dropped: it arrived after the timeout.
      expect(gate, findsNothing);
    });

    testWidgets('fails open when the installed version is unknown', (
      tester,
    ) async {
      serveDriver(backend, config: appConfigJson(androidMin: '9.0.0'));
      await pumpDriver(tester, backend, installed: null);
      expect(gate, findsNothing);
    });

    testWidgets('store link hook: only an https link shows the button', (
      tester,
    ) async {
      final opened = <Uri>[];
      serveDriver(
        backend,
        config: appConfigJson(
          androidMin: '1.0.0',
          storeUrl: 'https://store.example.invalid/fleetora-driver',
        ),
      );
      await pumpDriver(
        tester,
        backend,
        overrides: [
          storeLauncherProvider.overrideWithValue((uri) async {
            opened.add(uri);
            return true;
          }),
        ],
      );
      await tester.tap(find.byKey(const Key('update.store')));
      await tester.pumpAndSettle();
      expect(opened, [
        Uri.parse('https://store.example.invalid/fleetora-driver'),
      ]);
      expect(
        PlatformVersions.fromJson({'storeUrl': 'http://x.example/a'}).storeUrl,
        isNull,
      );
    });

    testWidgets(
      'read after sign-in, then at most once per 5 minutes on resume',
      (tester) async {
        var now = historyNow;
        serveDriver(backend);
        await pumpDriver(tester, backend, now: () => now);
        expect(configReads(backend), 1);
        void resume() {
          tester.binding
            ..handleAppLifecycleStateChanged(AppLifecycleState.inactive)
            ..handleAppLifecycleStateChanged(AppLifecycleState.hidden)
            ..handleAppLifecycleStateChanged(AppLifecycleState.paused)
            ..handleAppLifecycleStateChanged(AppLifecycleState.hidden)
            ..handleAppLifecycleStateChanged(AppLifecycleState.inactive)
            ..handleAppLifecycleStateChanged(AppLifecycleState.resumed);
        }

        now = historyNow.add(const Duration(minutes: 4));
        resume();
        await tester.pumpAndSettle();
        expect(configReads(backend), 1);
        now = historyNow.add(const Duration(minutes: 6));
        resume();
        await tester.pumpAndSettle();
        expect(configReads(backend), 2);
        // A minimum published meanwhile shows the gate after that resume.
        backend.on(
          'GET $appConfigPath',
          (_) => ok(appConfigJson(androidMin: '2.0.0')),
        );
        now = historyNow.add(const Duration(minutes: 12));
        resume();
        await tester.pumpAndSettle();
        expect(gate, findsOneWidget);
      },
    );
  });

  group('COD flag in Task details (OD-177)', () {
    late FakeBackend backend;
    setUp(() => backend = FakeBackend());

    const notice =
        "Cash collection isn't enabled right now. Contact your company.";

    Future<void> openCodTask(
      WidgetTester tester,
      Map<String, Object?>? config, {
      bool refused = false,
    }) async {
      tester.view.physicalSize = const Size(1080, 4800);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
      serveDriver(
        backend,
        config: config,
        tasks: [taskJson(7, status: 'OUT_FOR_DELIVERY', amount: '117.00')],
      );
      if (refused) backend.on('GET $appConfigPath', (_) => refuse(503));
      backend.on(
        'GET /driver/parcels/p-0007',
        (_) => ok(parcelJson(7, status: 'OUT_FOR_DELIVERY')),
      );
      await pumpDriver(
        tester,
        backend,
        overrides: [
          // The MapLibre view needs a device.
          pinMapBuilderProvider.overrideWithValue(
            (pin, label) => const SizedBox(height: 80),
          ),
        ],
      );
      await openTasksTab(tester);
      await tester.tap(find.byKey(const ValueKey('task.p-0007')));
      await tester.pumpAndSettle();
    }

    FleetoraButton primary(WidgetTester tester) =>
        tester.widget<FleetoraButton>(
          find.descendant(
            of: find.byKey(const Key('actionBar.primary')),
            matching: find.byType(FleetoraButton),
          ),
        );

    testWidgets('off: an inline notice and Confirm delivery disabled with '
        'that reason', (tester) async {
      await openCodTask(tester, appConfigJson(cod: false));
      expect(find.byKey(const Key('details.codDisabled')), findsOneWidget);
      expect(find.text(notice), findsNWidgets(2));
      expect(primary(tester).onPressed, isNull);
      // The failed action stays available.
      final secondary = tester.widget<FleetoraButton>(
        find.descendant(
          of: find.byKey(const Key('actionBar.secondary')),
          matching: find.byType(FleetoraButton),
        ),
      );
      expect(secondary.onPressed, isNotNull);
      expect(backend.calls.where((c) => c.method == 'POST'), isEmpty);
    });

    for (final (name, config, refused) in [
      ('on', appConfigJson(cod: true), false),
      ('unknown (config not loaded)', null, true),
    ]) {
      testWidgets('$name: unchanged, Confirm delivery enabled', (tester) async {
        await openCodTask(tester, config, refused: refused);
        expect(find.byKey(const Key('details.codDisabled')), findsNothing);
        expect(find.text(notice), findsNothing);
        expect(primary(tester).onPressed, isNotNull);
      });
    }
  });

  group('update gate at 200% text and with TalkBack', () {
    for (final locale in const [Locale('ar'), Locale('en')]) {
      testWidgets('360dp, ${locale.languageCode}', (tester) async {
        tester.platformDispatcher.textScaleFactorTestValue = 2;
        addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
        tester.view.physicalSize = const Size(1080, 2400);
        tester.view.devicePixelRatio = 3;
        addTearDown(tester.view.reset);
        final semantics = tester.ensureSemantics();
        final backend = FakeBackend();
        serveDriver(
          backend,
          config: appConfigJson(
            androidMin: '10.20.30',
            storeUrl: 'https://store.example.invalid/x',
          ),
        );
        await pumpDriver(tester, backend, locale: locale);
        expect(gate, findsOneWidget);
        expect(tester.takeException(), isNull);
        await expectAccessible(tester, 'update gate');
        semantics.dispose();
      });
    }
  });

  test('the gate widget is exported for the shell', () {
    expect(
      const UpdateRequiredPage(
        requirement: UpdateRequirement(installed: '0.1.0', required: '1.0.0'),
      ),
      isA<Widget>(),
    );
  });
}
