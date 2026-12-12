import 'dart:convert';

import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import '../custody/receive_test.dart' show pendingJson, servePending;
import '../support/a11y_walk.dart';
import '../support/fakes.dart';
import '../support/history_fixtures.dart';
import '../support/task_fixtures.dart';

/// Owner redesign task: Home (الرئيسية) and the four-item bottom bar.
Finder inCurrent(Finder matching) => find.descendant(
  of: find.byKey(const Key('home.current')),
  matching: matching,
);

void main() {
  late FakeBackend backend;
  setUp(() => backend = FakeBackend());

  void tall(WidgetTester tester) {
    tester.view.physicalSize = const Size(1080, 4800);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
  }

  group('bottom bar', () {
    testWidgets('four items; the selected one has the filled icon, a navy '
        'label and the amber indicator; tabs for TalkBack', (tester) async {
      final semantics = tester.ensureSemantics();
      serveDriver(backend);
      servePending(backend, const []);
      await pumpDriver(tester, backend);
      for (final (index, label) in [
        'Home',
        'Tasks',
        'History',
        'Account',
      ].indexed) {
        expect(
          find.descendant(
            of: find.byKey(Key('shell.nav.$index')),
            matching: find.text(label),
          ),
          findsOneWidget,
        );
        final node = tester.getSemantics(find.byKey(Key('shell.nav.$index')));
        expect(node.hint, 'Tab ${index + 1} of 4');
      }
      Finder icon(int index, IconData data) => find.descendant(
        of: find.byKey(Key('shell.nav.$index')),
        matching: find.byIcon(data),
      );
      expect(icon(0, Icons.home), findsOneWidget);
      expect(icon(1, Icons.assignment_outlined), findsOneWidget);
      expect(
        find.descendant(
          of: find.byKey(const Key('shell.nav.0')),
          matching: find.byKey(const Key('shell.nav.indicator')),
        ),
        findsOneWidget,
      );
      expect(
        tester.getSize(find.byKey(const Key('shell.nav.indicator'))).height,
        3,
      );
      await tester.tap(find.byKey(const Key('shell.nav.1')));
      await tester.pumpAndSettle();
      expect(icon(1, Icons.assignment), findsOneWidget);
      expect(icon(0, Icons.home_outlined), findsOneWidget);
      semantics.dispose();
    });

    testWidgets('Android back: another tab goes Home, Home leaves the app', (
      tester,
    ) async {
      final calls = <String>[];
      tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        SystemChannels.platform,
        (call) async {
          calls.add(call.method);
          return null;
        },
      );
      addTearDown(
        () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
          SystemChannels.platform,
          null,
        ),
      );
      serveDriver(backend);
      servePending(backend, const []);
      await pumpDriver(tester, backend);
      await tester.tap(find.byKey(const Key('shell.nav.2')));
      await tester.pumpAndSettle();
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('home.header')), findsOneWidget);
      expect(calls, isNot(contains('SystemNavigator.pop')));
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      expect(calls, contains('SystemNavigator.pop'));
    });
  });

  group('header', () {
    testWidgets('greeting by the Hebron hour with the first name; progress '
        'and the COD line from the server', (tester) async {
      serveDriver(backend);
      servePending(backend, const []);
      await pumpDriver(
        tester,
        backend,
        now: () => DateTime.utc(2026, 12, 11, 6),
      );
      expect(find.text('Good morning, Sami'), findsOneWidget);
      // 2 delivered + 1 failed of 3 + 2 assigned + 1 out for delivery.
      expect(find.text('3 of 6 done'), findsOneWidget);
      final bar = tester.widget<LinearProgressIndicator>(
        find.byKey(const Key('home.progress.bar')),
      );
      expect(bar.value, 0.5);
      expect(bar.minHeight, 6);
      expect(bar.color, FleetoraColors.amber);
      expect(find.text('Collected 480 ₪ · Left 187.50 ₪'), findsOneWidget);
    });

    testWidgets(
      'evening after 12:00; no tasks today; no COD line without COD',
      (tester) async {
        serveDriver(
          backend,
          tasks: const [],
          summary: daySummaryJson(
            assigned: 0,
            outForDelivery: 0,
            delivered: 0,
            failed: 0,
            expected: '0.00',
            collected: '0.00',
            codDeliveries: 0,
          ),
        );
        servePending(backend, const []);
        await pumpDriver(tester, backend);
        expect(find.text('Good evening, Sami'), findsOneWidget);
        expect(find.text('No tasks today'), findsOneWidget);
        expect(find.byKey(const Key('home.progress.bar')), findsNothing);
        expect(find.byKey(const Key('home.progress.cod')), findsNothing);
      },
    );
  });

  group('current task', () {
    testWidgets('the task out for delivery: badge, name, address, COD, the '
        'primary "Confirm delivery" and "Record failed delivery"', (
      tester,
    ) async {
      tall(tester);
      serveDriver(
        backend,
        tasks: [
          taskJson(1, recipientName: 'First assigned'),
          taskJson(
            2,
            status: 'OUT_FOR_DELIVERY',
            recipientName: 'Rana Odeh',
            amount: '480.00',
          ),
        ],
      );
      servePending(backend, const []);
      await pumpDriver(tester, backend);
      expect(inCurrent(find.text('Rana Odeh')), findsOneWidget);
      expect(inCurrent(find.text('Out for delivery')), findsOneWidget);
      expect(inCurrent(find.text('480 ₪')), findsOneWidget);
      expect(inCurrent(find.text('100 000 0002')), findsOneWidget);
      expect(inCurrent(find.text('Confirm delivery')), findsOneWidget);
      expect(inCurrent(find.text('Record failed delivery')), findsOneWidget);
      expect(
        inCurrent(find.byKey(const Key('home.current.next'))),
        findsNothing,
      );
      // Call, WhatsApp and navigate for a live task with the data.
      for (final key in ['call', 'whatsapp', 'navigate']) {
        final button = inCurrent(find.byKey(Key('home.current.$key')));
        expect(button, findsOneWidget, reason: key);
        expect(tester.getSize(button).height, greaterThanOrEqualTo(48));
      }
      // The assigned task is in the "Up next" rows, not the card.
      expect(
        find.descendant(
          of: find.byKey(const Key('home.upcoming')),
          matching: find.text('First assigned'),
        ),
        findsOneWidget,
      );
    });

    testWidgets('only assigned: the first one is "Next parcel" with Start '
        'delivery, which runs the Task details flow', (tester) async {
      tall(tester);
      serveDriver(backend, tasks: [taskJson(5), taskJson(6)]);
      servePending(backend, const []);
      backend.on(
        'POST /driver/parcels/p-0005/start-delivery',
        (_) => ok({
          ...parcelJson(
            5,
            status: 'OUT_FOR_DELIVERY',
            latitude: null,
            longitude: null,
          ),
          'revision': 2,
        }),
      );
      await pumpDriver(tester, backend);
      expect(inCurrent(find.text('Next parcel')), findsOneWidget);
      expect(inCurrent(find.text('Recipient 5')), findsOneWidget);
      await tester.tap(inCurrent(find.text('Start delivery')));
      await tester.pumpAndSettle();
      // The same confirm dialog as on Task details (OD-133).
      final dialog = find.byType(AlertDialog);
      expect(dialog, findsOneWidget);
      await tester.tap(
        find.descendant(
          of: dialog,
          matching: find.widgetWithText(FleetoraButton, 'Start delivery'),
        ),
      );
      await tester.pumpAndSettle();
      final start = backend.calls.where(
        (c) => c.path == '/driver/parcels/p-0005/start-delivery',
      );
      expect(start, hasLength(1));
      final body = start.single.body;
      final sent = body is String ? jsonDecode(body) as Map : body! as Map;
      expect(sent['revision'], 1);
    });

    testWidgets('tapping the card body opens the details inside Home', (
      tester,
    ) async {
      tall(tester);
      serveDriver(backend, tasks: [taskJson(5)]);
      servePending(backend, const []);
      backend.on(
        'GET /driver/parcels/p-0005',
        (_) => ok(
          parcelJson(5, status: 'ASSIGNED', latitude: null, longitude: null),
        ),
      );
      await pumpDriver(tester, backend);
      await tester.tap(find.byKey(const Key('home.current.open')));
      await tester.pumpAndSettle();
      expect(find.text('Parcel details'), findsOneWidget);
      // Still the Home tab.
      expect(
        find.descendant(
          of: find.byKey(const Key('shell.nav.0')),
          matching: find.byKey(const Key('shell.nav.indicator')),
        ),
        findsOneWidget,
      );
    });

    testWidgets('a suspended driver sees the card without actions', (
      tester,
    ) async {
      tall(tester);
      serveDriver(backend, tasks: [taskJson(5, status: 'OUT_FOR_DELIVERY')]);
      backend.on('GET /driver/auth/me', (_) => ok(me(suspended: true)));
      servePending(backend, const []);
      await pumpDriver(tester, backend);
      expect(find.byKey(const Key('home.current')), findsOneWidget);
      expect(inCurrent(find.byType(ActionBar)), findsNothing);
    });

    testWidgets('no task: the empty day with one icon, a title, a hint and '
        'Refresh', (tester) async {
      serveDriver(backend, tasks: const []);
      servePending(backend, const []);
      await pumpDriver(tester, backend);
      expect(find.byKey(const Key('home.current')), findsNothing);
      expect(
        find.text('No parcels are assigned to you right now'),
        findsOneWidget,
      );
      expect(find.text('Refresh'), findsOneWidget);
    });
  });

  group('rows and tiles', () {
    testWidgets('"Up next" shows at most 4 rows; See all opens Tasks', (
      tester,
    ) async {
      tall(tester);
      serveDriver(backend, tasks: [for (var i = 1; i <= 8; i++) taskJson(i)]);
      servePending(backend, const []);
      await pumpDriver(tester, backend);
      final rows = find.descendant(
        of: find.byKey(const Key('home.upcoming')),
        matching: find.byKey(const Key('taskRow.name')),
      );
      expect(rows, findsNWidgets(4));
      await tester.tap(find.byKey(const Key('home.seeAll')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('tasks.filters')), findsOneWidget);
    });

    testWidgets('the Receive tile shows the count, hidden at zero', (
      tester,
    ) async {
      tall(tester);
      serveDriver(backend);
      servePending(backend, [pendingJson(1), pendingJson(2)]);
      await pumpDriver(tester, backend);
      expect(find.byKey(const Key('custody.strip')), findsOneWidget);
      expect(
        find.descendant(
          of: find.byKey(const Key('custody.strip.label')),
          matching: find.text('2'),
        ),
        findsOneWidget,
      );
    });

    testWidgets('no Receive tile when nothing waits', (tester) async {
      serveDriver(backend);
      servePending(backend, const []);
      await pumpDriver(tester, backend);
      expect(find.byKey(const Key('custody.strip')), findsNothing);
    });
  });

  group('greeting boundary (Asia/Hebron, UTC+2 in winter)', () {
    for (final (code, morning, evening) in const [
      ('ar', 'صباح الخير، Sami', 'مساء الخير، Sami'),
      ('en', 'Good morning, Sami', 'Good evening, Sami'),
    ]) {
      testWidgets('$code: 11:59 is morning, 12:00 is evening', (tester) async {
        serveDriver(backend);
        servePending(backend, const []);
        await pumpDriver(
          tester,
          backend,
          locale: Locale(code),
          now: () => DateTime.utc(2026, 12, 11, 9, 59),
        );
        expect(find.text(morning), findsOneWidget);
        await tester.pumpWidget(const SizedBox());
        final next = FakeBackend();
        serveDriver(next);
        servePending(next, const []);
        await pumpDriver(
          tester,
          next,
          locale: Locale(code),
          now: () => DateTime.utc(2026, 12, 11, 10),
        );
        expect(find.text(evening), findsOneWidget);
      });
    }
  });

  for (final (moment, now) in [
    ('morning', DateTime.utc(2026, 12, 11, 6)),
    ('evening', DateTime.utc(2026, 12, 11, 10)),
  ]) {
    for (final locale in const [Locale('ar'), Locale('en')]) {
      for (final width in const [360.0, 411.0]) {
        testWidgets('${locale.languageCode} at ${width.toInt()}dp and 200% '
            'text, $moment greeting: Home fits and the TalkBack walk passes', (
          tester,
        ) async {
          final semantics = tester.ensureSemantics();
          tester.platformDispatcher.textScaleFactorTestValue = 2;
          addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
          tester.view.physicalSize = Size(width * 3, 800 * 3);
          tester.view.devicePixelRatio = 3;
          addTearDown(tester.view.reset);
          serveDriver(
            backend,
            tasks: [
              {
                ...taskJson(
                  1,
                  status: 'OUT_FOR_DELIVERY',
                  priority: 'URGENT',
                  amount: '1250.75',
                  recipientName: 'عبد الرحمن محمد أبو الهيجاء',
                ),
                'trackingNumber': 'FL-D614F96025324A348B740B9CF4B2DA4B',
              },
              taskJson(2),
              taskJson(3, amount: '25.00'),
            ],
          );
          servePending(backend, [pendingJson(1)]);
          await pumpDriver(tester, backend, locale: locale, now: () => now);
          expect(tester.takeException(), isNull);
          await tester.drag(
            find.byKey(const Key('home.list')),
            const Offset(0, -2000),
          );
          await tester.pumpAndSettle();
          expect(tester.takeException(), isNull);
          await tester.drag(
            find.byKey(const Key('home.list')),
            const Offset(0, 3000),
          );
          await tester.pumpAndSettle();
          await expectAccessible(tester, 'home');
          semantics.dispose();
        });
      }
    }
  }
}
