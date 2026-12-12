import 'dart:async';

import 'package:dio/dio.dart' show ResponseBody;
import 'package:fleetora_core/fleetora_core.dart';
import 'package:fleetora_driver/core/networking/resilience.dart';
import 'package:fleetora_driver/features/tasks/tasks_page.dart';
import 'package:flutter/material.dart';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/a11y_walk.dart';
import '../support/fakes.dart';
import '../support/ui.dart';
import '../support/task_fixtures.dart';
import '../tasks/task_details_test.dart' show overrides;

/// TalkBack walk of the key screens, Arabic first (DESIGN_SYSTEM_MOBILE.md
/// §10.7). Every interactive node must have an accessible name, each screen
/// has a header, nothing is announced twice in a row, and the Flutter
/// guidelines for 48dp targets, labelled targets and text contrast hold.
const _parcel = 'GET /driver/parcels/p-0007';

Map<String, Object?> _detail() => parcelJson(7, status: 'OUT_FOR_DELIVERY');

void _serve(FakeBackend backend) => backend
  ..on('GET /driver/auth/me', (_) => ok(me()))
  ..on(
    'GET /driver/location/sharing',
    (_) => ok({'sharing': false, 'revision': 0}),
  )
  ..on(
    'GET /driver/tasks',
    serveTasks([
      taskJson(
        7,
        status: 'OUT_FOR_DELIVERY',
        priority: 'URGENT',
        amount: '117.00',
      ),
      taskJson(8, amount: '5.250', currency: 'JOD'),
    ]),
  )
  ..on(_parcel, (_) => ok(_detail()));

Future<void> _signedIn(
  WidgetTester tester,
  FakeBackend backend,
  Locale locale,
) async {
  _serve(backend);
  await pumpApp(
    tester,
    backend,
    MemoryTokens(Tokens.fromJson(tokenPair('1'))),
    locale: locale,
    overrides: overrides,
  );
}

final _list = find.byWidgetPredicate(
  (w) => w is Scrollable && w.axisDirection == AxisDirection.down,
);

Future<void> _openDetails(WidgetTester tester) async {
  await openTasksTab(tester);
  await tester.scrollUntilVisible(
    find.byKey(const ValueKey('task.p-0007')),
    200,
    scrollable: _list.first,
  );
  await tester.pumpAndSettle();
  await tester.tap(find.byKey(const ValueKey('task.p-0007')));
  await tester.pumpAndSettle();
}

Iterable<String> _labels(WidgetTester tester) =>
    walkSemantics(tester).map(semanticsName);

void main() {
  late FakeBackend backend;
  setUp(() => backend = FakeBackend());

  for (final locale in const [Locale('ar'), Locale('en')]) {
    final ar = locale.languageCode == 'ar';
    group('TalkBack walk (${locale.languageCode})', () {
      testWidgets('sign-in', (tester) async {
        final semantics = tester.ensureSemantics();
        backend.on('GET /driver/auth/me', (_) => ok(me()));
        await pumpApp(tester, backend, MemoryTokens(), locale: locale);
        await expectAccessible(tester, 'sign-in');
        // Errors after an empty submit are read once, from a live region.
        await tester.tap(find.byKey(const Key('login.submit')));
        await tester.pumpAndSettle();
        await expectAccessible(tester, 'sign-in errors');
        semantics.dispose();
      });

      testWidgets('tasks, details, dialogs and profile', (tester) async {
        final semantics = tester.ensureSemantics();
        // The copy button's clipboard call answers like a phone.
        tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
          SystemChannels.platform,
          (call) async => null,
        );
        addTearDown(
          () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
            SystemChannels.platform,
            null,
          ),
        );
        await _signedIn(tester, backend, locale);
        await expectAccessible(tester, 'home');
        await openTasksTab(tester);
        await expectAccessible(tester, 'tasks');
        final labels = _labels(tester).toList();
        // Tracking number digit by digit; amounts with the currency's name;
        // status and priority badges named, not only colored.
        expect(
          labels,
          contains(
            contains(
              ar
                  ? 'رقم التتبع 1 0 0 0 0 0 0 0 0 7'
                  : 'Tracking number 1 0 0 0 0 0 0 0 0 7',
            ),
          ),
        );
        expect(labels, contains(contains(ar ? '117 شيكل' : '117 shekels')));
        expect(
          labels,
          contains(
            contains(ar ? 'الحالة: قيد التوصيل' : 'Status: Out for delivery'),
          ),
        );
        expect(
          labels,
          contains(contains(ar ? 'الأولوية: عاجلة' : 'Priority: Urgent')),
        );

        // Offline banner: read once from a polite live region.
        final container = ProviderScope.containerOf(
          tester.element(find.byType(TasksPage)),
        );
        container.read(connectivityProvider.notifier).unreachable();
        await tester.pumpAndSettle();
        expect(
          tester.getSemantics(find.byKey(const Key('connectionBanner'))),
          isSemantics(isLiveRegion: true),
        );
        await expectAccessible(tester, 'tasks offline');
        container.read(connectivityProvider.notifier).reachable();
        await tester.pumpAndSettle();

        await _openDetails(tester);
        await expectAccessible(tester, 'details');
        final details = _labels(tester).toList();
        // The COD section is further down the details.
        await tester.scrollUntilVisible(
          find.text('117 ₪'),
          200,
          scrollable: _list.first,
        );
        await tester.pumpAndSettle();
        details.addAll(_labels(tester));
        expect(
          details,
          contains(
            contains(
              ar
                  ? 'رقم التتبع 1 0 0 0 0 0 0 0 0 7'
                  : 'Tracking number 1 0 0 0 0 0 0 0 0 7',
            ),
          ),
        );
        expect(details, contains(contains(ar ? '117 شيكل' : '117 shekels')));
        expect(
          details,
          contains(
            contains(ar ? 'الحالة: قيد التوصيل' : 'Status: Out for delivery'),
          ),
        );

        // COD dialog: named, readable and its result announced.
        await tester.tap(find.text(ar ? 'تأكيد التسليم' : 'Confirm delivery'));
        await tester.pumpAndSettle();
        await expectAccessible(tester, 'COD dialog', dialog: true);
        // OD-228 (DRIVER_BACKLOG 21): the amount is read with the
        // currency's name, never its sign.
        expect(
          _labels(tester),
          contains(contains(ar ? '117 شيكل' : '117 shekels')),
        );
        expect(_labels(tester), isNot(contains(contains('₪'))));
        await tester.tap(find.text(ar ? 'إلغاء' : 'Cancel'));
        await tester.pumpAndSettle();

        // Failed delivery sheet.
        await tester.tap(
          find.text(ar ? 'تسجيل تعذر التسليم' : 'Record failed delivery'),
        );
        await tester.pumpAndSettle();
        await expectAccessible(tester, 'failed sheet');
        await tester.ensureVisible(find.text(ar ? 'إلغاء' : 'Cancel').last);
        await tester.pumpAndSettle();
        await tester.tap(find.text(ar ? 'إلغاء' : 'Cancel').last);
        await tester.pumpAndSettle();

        // Success toast: a polite live region with a named dismiss control.
        await tester.scrollUntilVisible(
          find.byKey(const Key('details.copyTracking')),
          -200,
          scrollable: _list.first,
        );
        await tester.pumpAndSettle();
        await tester.tap(find.byKey(const Key('details.copyTracking')));
        for (
          var i = 0;
          i < 20 && find.byType(SnackBar).evaluate().isEmpty;
          i++
        ) {
          await tester.pump(const Duration(milliseconds: 50));
        }
        await tester.pump(const Duration(milliseconds: 500));
        // The toast's text is inside a polite live region.
        expect(
          find.semantics.byPredicate(
            (node) =>
                node.getSemanticsData().flagsCollection.isLiveRegion &&
                node.getSemanticsData().label.contains(
                  ar ? 'تم نسخ رقم التتبع' : 'Tracking number copied',
                ),
          ),
          findsOne,
        );
        await expectAccessible(tester, 'details toast');
        await tester.pumpAndSettle(const Duration(seconds: 5));

        await tester.tap(find.byType(BackButtonIcon));
        await tester.pumpAndSettle();
        await tester.tap(find.text(ar ? 'حسابي' : 'Account'));
        await tester.pumpAndSettle();
        await expectAccessible(tester, 'profile');
        semantics.dispose();
      });
    });
  }

  group('200% text at 360dp without clipped or overlapping text', () {
    for (final locale in const [Locale('ar'), Locale('en')]) {
      testWidgets('details, dialogs and the location card '
          '(${locale.languageCode})', (tester) async {
        final ar = locale.languageCode == 'ar';
        tester.platformDispatcher.textScaleFactorTestValue = 2;
        addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
        tester.view.physicalSize = const Size(1080, 2400);
        tester.view.devicePixelRatio = 3;
        addTearDown(tester.view.reset);
        await _signedIn(tester, backend, locale);
        expect(tester.takeException(), isNull);
        await _openDetails(tester);
        expect(tester.takeException(), isNull);
        // Every part of the details scrolls into view without overflow.
        await tester.scrollUntilVisible(
          find.text(ar ? 'محاولات التسليم' : 'Delivery attempts'),
          300,
          scrollable: _list.first,
        );
        expect(tester.takeException(), isNull);
        await tester.tap(find.text(ar ? 'تأكيد التسليم' : 'Confirm delivery'));
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
        await tester.tap(find.text(ar ? 'إلغاء' : 'Cancel'));
        await tester.pumpAndSettle();
        await tester.tap(
          find.text(ar ? 'تسجيل تعذر التسليم' : 'Record failed delivery'),
        );
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
        await tester.ensureVisible(find.text(ar ? 'إلغاء' : 'Cancel').last);
        await tester.pumpAndSettle();
        await tester.tap(find.text(ar ? 'إلغاء' : 'Cancel').last);
        await tester.pumpAndSettle();
        await tester.tap(find.byType(BackButtonIcon));
        await tester.pumpAndSettle();
        await tester.tap(find.text(ar ? 'حسابي' : 'Account'));
        await tester.pumpAndSettle();
        await tester.scrollUntilVisible(
          find.byKey(const Key('sharing.start')),
          300,
          scrollable: _list.first,
        );
        expect(tester.takeException(), isNull);
      });
    }
  });

  testWidgets('reduced motion: loading shows static skeletons, no spinner', (
    tester,
  ) async {
    tester.platformDispatcher.accessibilityFeaturesTestValue =
        const FakeAccessibilityFeatures(disableAnimations: true);
    addTearDown(tester.platformDispatcher.clearAccessibilityFeaturesTestValue);
    backend
      ..on('GET /driver/auth/me', (_) => ok(me()))
      ..on('GET /driver/location/sharing', (_) => ok({'sharing': false}));
    // The list never answers: Tasks stays in its Loading state.
    final pending = Completer<ResponseBody>();
    backend.on(
      'GET /driver/tasks',
      (call) =>
          call.query['pageSize'] == '1' || call.query.containsKey('status')
          ? pageResponse(const [], 1, 1)
          : pending.future,
    );
    await pumpApp(
      tester,
      backend,
      MemoryTokens(Tokens.fromJson(tokenPair('1'))),
      settle: false,
    );
    for (var i = 0; i < 10; i++) {
      await tester.pump(const Duration(milliseconds: 50));
    }
    // Static skeletons on Home, never a spinner.
    expect(find.byKey(const Key('home.skeletons')), findsOneWidget);
    expect(find.byType(CircularProgressIndicator), findsNothing);
    pending.complete(pageResponse(const [], 1, 25));
    await tester.pumpAndSettle();
  });
}
