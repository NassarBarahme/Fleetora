import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/fakes.dart';
import '../support/task_fixtures.dart';
import '../support/ui.dart';
import 'tasks_page_test.dart' show signedIn, taskCalls;

/// OD-154, OD-166: one tab row is both the status filter and the open-task
/// counts. Each tab shows the server's own `total` (one `pageSize=1` read
/// per status, and one without a status for "All"), never a count of loaded
/// items and never a sum made on the phone. The old summary card is gone.
List<Map<String, Object?>> mixed() => [
  for (var i = 1; i <= 27; i++) taskJson(i, status: 'ASSIGNED'),
  for (var i = 28; i <= 30; i++) taskJson(i, status: 'OUT_FOR_DELIVERY'),
  taskJson(31, status: 'FAILED_DELIVERY'),
];

Finder tab(String key) => find.byKey(Key('tasks.filter.$key'));

String countText(WidgetTester tester, String key) =>
    tester.widget<Text>(find.byKey(Key('tasks.summary.$key'))).data!;

void main() {
  late FakeBackend backend;
  setUp(() => backend = FakeBackend());

  testWidgets('each tab shows its server count; the summary card is gone', (
    tester,
  ) async {
    backend.on('GET /driver/tasks', serveTasks(mixed()));
    await signedIn(tester, backend);
    expect(find.byKey(const Key('tasks.summary')), findsNothing);
    // 27 assigned and 31 in all, although only 25 tasks are loaded.
    expect(countText(tester, 'ALL'), '31');
    expect(countText(tester, 'ASSIGNED'), '27');
    expect(countText(tester, 'OUT_FOR_DELIVERY'), '3');
    expect(countText(tester, 'FAILED_DELIVERY'), '1');
    final reads = [
      for (final c in backend.calls)
        if (c.path == '/driver/tasks' && c.query['pageSize'] == '1') c.query,
    ];
    expect(reads, hasLength(4));
    expect(reads.map((q) => q['status']).toSet(), {
      null,
      'ASSIGNED',
      'OUT_FOR_DELIVERY',
      'FAILED_DELIVERY',
    });
    expect(reads.every((q) => q['page'] == '1'), isTrue);
    expect(backend.calls.where((c) => c.method != 'GET'), isEmpty);
  });

  testWidgets('the tab is announced with its name, count and selection', (
    tester,
  ) async {
    final semantics = tester.ensureSemantics();
    backend.on('GET /driver/tasks', serveTasks(mixed()));
    await signedIn(tester, backend);
    expect(
      tester.getSemantics(tab('ASSIGNED')),
      isSemantics(
        label: 'Assigned: 27',
        isButton: true,
        isSelected: false,
        hasSelectedState: true,
        isInMutuallyExclusiveGroup: true,
        hasTapAction: true,
      ),
    );
    expect(
      tester.getSemantics(tab('ALL')),
      isSemantics(label: 'All: 31', isSelected: true, hasSelectedState: true),
    );
    semantics.dispose();
  });

  testWidgets('selecting a tab filters as before and shows the result count', (
    tester,
  ) async {
    backend.on('GET /driver/tasks', serveTasks(mixed()));
    await signedIn(tester, backend);
    expect(find.byKey(const Key('tasks.results')), findsNothing);
    await tester.tap(tab('OUT_FOR_DELIVERY'));
    await tester.pumpAndSettle();
    expect(taskCalls(backend).last.query, {
      'status': 'OUT_FOR_DELIVERY',
      'page': '1',
      'pageSize': '25',
    });
    expect(find.byKey(const ValueKey('task.p-0028')), findsOneWidget);
    expect(find.byKey(const ValueKey('task.p-0001')), findsNothing);
    // Filtered: the server's total for the filter, at the end of the meta line.
    expect(find.text('Results: 3'), findsOneWidget);
    await tester.tap(tab('ALL'));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('task.p-0001')), findsOneWidget);
  });

  testWidgets('the Refresh button reloads the counts too', (tester) async {
    final tasks = mixed();
    backend.on('GET /driver/tasks', (call) => serveTasks(tasks)(call));
    await signedIn(tester, backend);
    tasks.add(taskJson(40, status: 'FAILED_DELIVERY'));
    await tester.tap(find.byKey(const Key('tasks.reload')));
    await tester.pumpAndSettle();
    expect(countText(tester, 'FAILED_DELIVERY'), '2');
    expect(countText(tester, 'ALL'), '32');
  });

  testWidgets('a failed counts read shows the tabs without numbers; the list '
      'still shows', (tester) async {
    backend.on(
      'GET /driver/tasks',
      (call) => call.query['pageSize'] == '1'
          ? refuse(503)
          : serveTasks(mixed())(call),
    );
    await signedIn(tester, backend);
    expect(tab('ASSIGNED'), findsOneWidget);
    expect(find.byKey(const Key('tasks.summary.ASSIGNED')), findsNothing);
    expect(find.byKey(const ValueKey('task.p-0001')), findsOneWidget);
  });

  for (final code in ['en', 'ar']) {
    testWidgets('$code at 360dp and 200% text: tabs, search and cards fit; '
        'tabs are 48dp', (tester) async {
      tester.platformDispatcher.textScaleFactorTestValue = 2;
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      tester.view.physicalSize = const Size(720, 1600);
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      backend.on('GET /driver/tasks', serveTasks(mixed()));
      await signedIn(tester, backend, locale: Locale(code));
      expect(tester.takeException(), isNull);
      expect(tester.getSize(tab('ALL')).height, greaterThanOrEqualTo(48));
      await openSearch(tester);
      await tester.enterText(find.byKey(const Key('tasks.search')), '0001');
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      expect(
        tester.getSize(find.byKey(const Key('tasks.search'))).height,
        greaterThanOrEqualTo(44),
      );
    });
  }
}
