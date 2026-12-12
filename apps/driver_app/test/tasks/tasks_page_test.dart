import 'dart:async';

import 'package:dio/dio.dart';
import 'package:fleetora_core/fleetora_core.dart';
import 'package:fleetora_driver/core/clock.dart';
import 'package:fleetora_driver/features/tasks/data/tasks_repository.dart';
import 'package:fleetora_driver/core/widgets/surfaces.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/misc.dart' show Override;
import 'package:flutter_test/flutter_test.dart';

import '../support/fakes.dart';
import '../support/ui.dart';
import '../support/task_fixtures.dart';

/// Fixed Hebron winter clock: 10:00Z is 12:00 PM in Asia/Hebron.
final clock = [DateTime.utc(2026, 12, 8, 10)];
List<Override> get fixedClock => [
  clockProvider.overrideWithValue(() => clock.first),
];

/// The vertical task list (the filter chips scroll sideways inside it).
final taskList = find.byWidgetPredicate(
  (w) => w is Scrollable && w.axisDirection == AxisDirection.down,
);

Finder card(String parcelId) => find.byKey(ValueKey('task.$parcelId'));

List<String> visibleOrder(WidgetTester tester) {
  final cards = tester
      .widgetList(
        find.byWidgetPredicate(
          (w) =>
              w.key is ValueKey<String> &&
              (w.key! as ValueKey<String>).value.startsWith('task.'),
        ),
      )
      .map((w) => (w.key! as ValueKey<String>).value.substring(5))
      .toList();
  cards.sort(
    (a, b) =>
        tester.getTopLeft(card(a)).dy.compareTo(tester.getTopLeft(card(b)).dy),
  );
  return cards;
}

Future<void> signedIn(
  WidgetTester tester,
  FakeBackend backend, {
  Locale locale = const Locale('en'),
  Map<String, Object?>? identity,
  bool settle = true,
  List<Override> overrides = const [],
  bool home = false,
}) async {
  backend.on('GET /driver/auth/me', (_) => ok(identity ?? me()));
  await pumpApp(
    tester,
    backend,
    MemoryTokens(Tokens.fromJson(tokenPair('1'))),
    locale: locale,
    overrides: [...fixedClock, ...overrides],
    settle: settle,
  );
  // Home is the first tab; most of these tests are about the Tasks tab.
  if (home) return;
  final tasksTab = find.byKey(const Key('shell.nav.1'));
  if (!settle) {
    for (var i = 0; i < 40 && tasksTab.evaluate().isEmpty; i++) {
      await tester.pump(const Duration(milliseconds: 50));
    }
    if (tasksTab.evaluate().isEmpty) return;
    await tester.tap(tasksTab);
    await tester.pump();
    await tester.pump();
    return;
  }
  if (tasksTab.evaluate().isNotEmpty) {
    await tester.tap(tasksTab);
    await tester.pumpAndSettle();
  }
}

Future<void> pumpUntil(WidgetTester tester, Finder finder) async {
  for (var i = 0; i < 40 && finder.evaluate().isEmpty; i++) {
    await tester.pump(const Duration(milliseconds: 50));
  }
}

/// The list's reads; the summary's `pageSize=1` total reads (OD-154) are
/// checked in task_summary_test.dart.
List<Call> taskCalls(FakeBackend backend) => [
  for (final c in backend.calls)
    if (c.path == '/driver/tasks' && c.query['pageSize'] != '1') c,
];

void main() {
  late FakeBackend backend;
  setUp(() => backend = FakeBackend());

  testWidgets('shows skeleton rows in one surface while the first page loads, '
      'announced as loading, never Empty', (tester) async {
    final pending = Completer<ResponseBody>();
    // The All list read waits; the summary's 1-item reads (OD-154) and
    // Home's out-for-delivery read answer.
    backend.on(
      'GET /driver/tasks',
      (call) =>
          call.query['pageSize'] == '1' || call.query.containsKey('status')
          ? pageResponse(const <Map<String, Object?>>[], 1, 1)
          : pending.future,
    );
    await signedIn(tester, backend, settle: false);
    final skeletons = find.byKey(const Key('tasks.skeletons'));
    await pumpUntil(tester, skeletons);
    expect(skeletons, findsOneWidget);
    expect(
      find.descendant(of: skeletons, matching: find.byType(GroupedSurface)),
      findsOneWidget,
    );
    expect(
      find.descendant(of: skeletons, matching: find.byType(Card)),
      findsNothing,
    );
    // Static placeholders: no spinner (reduced motion is respected).
    expect(find.byType(CircularProgressIndicator), findsNothing);
    final semantics = tester.ensureSemantics();
    expect(
      tester.getSemantics(skeletons),
      isSemantics(label: 'Loading your tasks…', isLiveRegion: true),
    );
    semantics.dispose();
    expect(find.byType(EmptyState), findsNothing);
    pending.complete(pageResponse([], 1, 25));
    await tester.pumpAndSettle();
    expect(find.byType(EmptyState), findsOneWidget);
  });

  testWidgets('keeps the server order exactly; the app never sorts', (
    tester,
  ) async {
    // Deliberately not in any client-side order: NORMAL, URGENT, HIGH, NORMAL.
    final served = [
      taskJson(9, priority: 'NORMAL'),
      taskJson(2, priority: 'URGENT'),
      taskJson(7, priority: 'HIGH'),
      taskJson(1, priority: 'NORMAL'),
    ];
    backend.on('GET /driver/tasks', serveTasks(served));
    // A tall phone so all four cards are built at once.
    tester.view.physicalSize = const Size(1080, 4800);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    await signedIn(tester, backend);
    expect(visibleOrder(tester), ['p-0009', 'p-0002', 'p-0007', 'p-0001']);
    final first = taskCalls(backend).first;
    expect(first.query, {'page': '1', 'pageSize': '25'});
  });

  testWidgets(
    'a card shows status, priority, recipient, destination and money',
    (tester) async {
      // A tall phone: the summary and search sit above the cards (OD-154).
      tester.view.physicalSize = const Size(1080, 4800);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
      backend.on(
        'GET /driver/tasks',
        serveTasks([
          taskJson(
            3,
            status: 'OUT_FOR_DELIVERY',
            priority: 'URGENT',
            amount: '117.50',
            recipientName: 'Rana Odeh',
          ),
          taskJson(4, priority: 'HIGH', amount: '5.250', currency: 'JOD'),
          taskJson(5),
        ]),
      );
      await signedIn(tester, backend);
      final first = card('p-0003');
      for (final text in [
        'Out for delivery',
        'Urgent',
        'Rana Odeh',
        // Address parts keep their own direction (isolates, OD-166).
        'Nablus, Rafidia Street 3',
        '117.50 ₪',
      ]) {
        expect(
          find.descendant(of: first, matching: find.textContaining(text)),
          findsOneWidget,
          reason: text,
        );
      }
      // The status in words beside its dot; no badge on a row.
      expect(
        find.descendant(of: first, matching: find.text('Out for delivery')),
        findsOneWidget,
      );
      expect(
        find.descendant(of: first, matching: find.byType(StatusBadge)),
        findsNothing,
      );
      expect(
        find.descendant(of: card('p-0004'), matching: find.text('5.250 JOD')),
        findsOneWidget,
      );
      expect(
        find.descendant(of: card('p-0004'), matching: find.text('High')),
        findsOneWidget,
      );
      // No priority marker and no money line when nothing to collect.
      expect(
        find.descendant(of: card('p-0005'), matching: find.text('Normal')),
        findsNothing,
      );
      expect(
        find.descendant(
          of: card('p-0005'),
          matching: find.textContaining('COD'),
        ),
        findsNothing,
      );
      final money = tester.widget<Text>(find.text('117.50 ₪'));
      expect(money.textDirection, TextDirection.ltr);
    },
  );

  testWidgets('"Last updated" (Asia/Hebron time) only once the list is '
      'older than two minutes', (tester) async {
    backend.on('GET /driver/tasks', serveTasks([taskJson(1)]));
    await signedIn(tester, backend);
    expect(find.byKey(const Key('tasks.updated')), findsNothing);
    clock.first = DateTime.utc(2026, 12, 8, 10, 2, 1);
    addTearDown(() => clock.first = DateTime.utc(2026, 12, 8, 10));
    // Any rebuild re-checks the age (the same filter: no new read).
    await tester.tap(find.byKey(const Key('tasks.filter.ALL')));
    await tester.pumpAndSettle();
    expect(find.text('Last updated: 12:00 PM'), findsOneWidget);
  });

  group('filters', () {
    testWidgets('a status filter asks the server and keeps its order', (
      tester,
    ) async {
      backend.on(
        'GET /driver/tasks',
        serveTasks([
          taskJson(5, status: 'OUT_FOR_DELIVERY'),
          taskJson(1, status: 'ASSIGNED'),
          taskJson(3, status: 'OUT_FOR_DELIVERY'),
        ]),
      );
      await signedIn(tester, backend);
      // The chips scroll sideways (OD-153): bring this one into view.
      await tester.ensureVisible(
        find.byKey(const Key('tasks.filter.OUT_FOR_DELIVERY')),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('tasks.filter.OUT_FOR_DELIVERY')));
      await tester.pumpAndSettle();
      expect(taskCalls(backend).last.query, {
        'status': 'OUT_FOR_DELIVERY',
        'page': '1',
        'pageSize': '25',
      });
      expect(visibleOrder(tester), ['p-0005', 'p-0003']);
    });

    testWidgets('empty with no filter: the header Refresh is the only action', (
      tester,
    ) async {
      backend.on('GET /driver/tasks', serveTasks([]));
      await signedIn(tester, backend);
      expect(find.text('No tasks assigned to you right now.'), findsOneWidget);
      expect(find.text('Show all'), findsNothing);
      expect(find.text('Refresh'), findsOneWidget);
    });

    testWidgets('empty inside a filter offers Show all, which clears it', (
      tester,
    ) async {
      backend.on('GET /driver/tasks', serveTasks([taskJson(1)]));
      await signedIn(tester, backend);
      // The chips scroll sideways (OD-153): bring this one into view.
      await tester.ensureVisible(
        find.byKey(const Key('tasks.filter.FAILED_DELIVERY')),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('tasks.filter.FAILED_DELIVERY')));
      await tester.pumpAndSettle();
      expect(find.text('No tasks with this status right now.'), findsOneWidget);
      await tester.tap(find.text('Show all'));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('tasks.filter.ALL')), findsOneWidget);
      expect(card('p-0001'), findsOneWidget);
    });
  });

  group('errors', () {
    testWidgets(
      'a failed first page is the Error state with mapped copy, never Empty',
      (tester) async {
        var fail = true;
        backend.on(
          'GET /driver/tasks',
          (call) => fail ? refuse(404) : serveTasks([taskJson(1)])(call),
        );
        await signedIn(tester, backend);
        expect(find.byType(ErrorState), findsOneWidget);
        expect(find.byType(EmptyState), findsNothing);
        expect(find.text('Not found.'), findsOneWidget);
        expect(find.textContaining('Server message'), findsNothing);
        fail = false;
        await tester.tap(find.text('Try again'));
        await tester.pumpAndSettle();
        expect(card('p-0001'), findsOneWidget);
      },
    );

    testWidgets(
      'a failed refresh keeps the loaded tasks and tells the driver',
      (tester) async {
        var fail = false;
        backend.on(
          'GET /driver/tasks',
          (call) => fail ? refuse(404) : serveTasks([taskJson(1)])(call),
        );
        await signedIn(tester, backend);
        fail = true;
        await pullToRefresh(tester);
        await tester.pumpAndSettle();
        expect(card('p-0001'), findsOneWidget);
        expect(find.byType(ErrorState), findsNothing);
        expect(find.text('Not found.'), findsOneWidget);
      },
    );
  });

  group('OD-134 infinite scroll', () {
    final thirty = [for (var i = 1; i <= 30; i++) taskJson(i)];

    testWidgets(
      'loads page 2 at the end with a footer loader, in server order',
      (tester) async {
        final page2 = Completer<ResponseBody>();
        backend.on(
          'GET /driver/tasks',
          (call) => call.query['page'] == '2'
              ? page2.future
              : serveTasks(thirty)(call),
        );
        await signedIn(tester, backend);
        await tester.scrollUntilVisible(
          find.byKey(const Key('tasks.footer.loading')),
          500,
          scrollable: taskList,
        );
        // The request leaves on the next frames (Dio is asynchronous).
        for (var i = 0; i < 5; i++) {
          await tester.pump(const Duration(milliseconds: 50));
        }
        expect(
          taskCalls(backend).where((c) => c.query['page'] == '2'),
          hasLength(1),
        );
        expect(card('p-0025'), findsOneWidget);
        page2.complete(pageResponse(thirty, 2, 25));
        await tester.pumpAndSettle();
        await tester.scrollUntilVisible(
          card('p-0030'),
          300,
          scrollable: taskList,
        );
        expect(find.byKey(const Key('tasks.footer.loading')), findsNothing);
        expect(
          taskCalls(backend).where((c) => c.query['page'] == '2'),
          hasLength(1),
        );
      },
    );

    testWidgets(
      'a failed next page shows a footer retry row and keeps loaded tasks',
      (tester) async {
        var failing = true;
        backend.on(
          'GET /driver/tasks',
          (call) => serveTasks(thirty, failPages: failing ? {2} : {})(call),
        );
        await signedIn(tester, backend);
        await tester.scrollUntilVisible(
          find.byKey(const Key('tasks.footer.retry')),
          500,
          scrollable: taskList,
        );
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('tasks.footer.retry')), findsOneWidget);
        expect(
          find.descendant(
            of: find.byKey(const Key('tasks.footer.retry')),
            matching: find.text(
              'Something went wrong on the server. Try again.',
            ),
          ),
          findsOneWidget,
        );
        expect(card('p-0025'), findsOneWidget);
        expect(find.byType(ErrorState), findsNothing);
        failing = false;
        await tester.tap(
          find.descendant(
            of: find.byKey(const Key('tasks.footer.retry')),
            matching: find.text('Try again'),
          ),
        );
        await tester.pumpAndSettle();
        await tester.scrollUntilVisible(
          card('p-0030'),
          300,
          scrollable: taskList,
        );
        expect(find.byKey(const Key('tasks.footer.retry')), findsNothing);
      },
    );

    testWidgets('pull-to-refresh reloads page 1 and updates the time', (
      tester,
    ) async {
      backend.on('GET /driver/tasks', serveTasks(thirty));
      await signedIn(tester, backend);
      clock.first = DateTime.utc(2026, 12, 8, 10, 5);
      addTearDown(() => clock.first = DateTime.utc(2026, 12, 8, 10));
      await tester.fling(taskList, const Offset(0, 400), 1000);
      await tester.pumpAndSettle();
      // The All list (shared with Home) read page 1 twice.
      expect(
        taskCalls(backend).where(
          (c) => c.query['page'] == '1' && !c.query.containsKey('status'),
        ),
        hasLength(2),
      );
      // Fresh again: no "Last updated" until it is two minutes old.
      expect(find.byKey(const Key('tasks.updated')), findsNothing);
      clock.first = DateTime.utc(2026, 12, 8, 10, 8);
      await tester.tap(find.byKey(const Key('tasks.filter.ALL')));
      await tester.pumpAndSettle();
      expect(find.text('Last updated: 12:05 PM'), findsOneWidget);
    });
  });

  testWidgets(
    'a suspended driver sees the read-only banner and can still read',
    (tester) async {
      backend.on('GET /driver/tasks', serveTasks([taskJson(1)]));
      await signedIn(tester, backend, identity: me(suspended: true));
      expect(find.textContaining('Your account is suspended.'), findsOneWidget);
      expect(card('p-0001'), findsOneWidget);
    },
  );

  testWidgets('DRIVER_OFFBOARDED moves to the closed-account screen', (
    tester,
  ) async {
    var offboarded = false;
    backend
      ..on('GET /driver/auth/me', (_) => ok(me(offboarded: offboarded)))
      ..on('GET /driver/tasks', (_) {
        offboarded = true;
        return refuse(403, code: 'DRIVER_OFFBOARDED');
      });
    await pumpApp(
      tester,
      backend,
      MemoryTokens(Tokens.fromJson(tokenPair('1'))),
      overrides: fixedClock,
    );
    expect(find.text('Your account is no longer active'), findsOneWidget);
  });

  for (final (code, label) in [
    ('en', 'Out for delivery'),
    ('ar', 'قيد التوصيل'),
  ]) {
    testWidgets('$code at 360dp and 200% text: no overflow, Latin digits LTR', (
      tester,
    ) async {
      tester.platformDispatcher.textScaleFactorTestValue = 2;
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      tester.view.physicalSize = const Size(1080, 2400);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
      backend.on(
        'GET /driver/tasks',
        serveTasks([
          taskJson(
            1,
            status: 'OUT_FOR_DELIVERY',
            priority: 'URGENT',
            amount: '1250.75',
          ),
          taskJson(2),
        ]),
      );
      await signedIn(tester, backend, locale: Locale(code));
      expect(tester.takeException(), isNull);
      expect(find.text(label), findsWidgets);
      await tester.scrollUntilVisible(
        find.text('1,250.75 ₪'),
        200,
        scrollable: taskList,
      );
      expect(tester.takeException(), isNull);
      expect(
        tester.widget<Text>(find.text('1,250.75 ₪')).textDirection,
        TextDirection.ltr,
      );
      final filter = tester.getSize(find.byKey(const Key('tasks.filter.ALL')));
      expect(filter.height, greaterThanOrEqualTo(48));
    });
  }

  testWidgets(
    'mock source lists sample tasks with the sample banner and no API call',
    (tester) async {
      backend.on('GET /driver/auth/me', (_) => ok(me()));
      await pumpApp(
        tester,
        backend,
        MemoryTokens(Tokens.fromJson(tokenPair('1'))),
        tasksSource: TasksSource.mock,
        overrides: fixedClock,
      );
      expect(find.text('Sample data — not real tasks.'), findsOneWidget);
      expect(taskCalls(backend), isEmpty);
      expect(visibleOrder(tester), isNotEmpty);
    },
  );
}
