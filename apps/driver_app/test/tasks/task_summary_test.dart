import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/fakes.dart';
import '../support/task_fixtures.dart';
import 'tasks_page_test.dart' show signedIn;

/// OD-154: the open-task summary shows the server's own `total` for each
/// status (one `pageSize=1` read per status), never a count of loaded items.
const summary = Key('tasks.summary');

List<Map<String, Object?>> mixed() => [
  for (var i = 1; i <= 27; i++) taskJson(i, status: 'ASSIGNED'),
  for (var i = 28; i <= 30; i++) taskJson(i, status: 'OUT_FOR_DELIVERY'),
  taskJson(31, status: 'FAILED_DELIVERY'),
];

Finder count(String status) => find.byKey(Key('tasks.summary.$status'));

String countText(WidgetTester tester, String status) => tester
    .widget<Text>(
      find.descendant(
        of: count(status),
        matching: find.byKey(const Key('tasks.summary.count')),
      ),
    )
    .data!;

void main() {
  late FakeBackend backend;
  setUp(() => backend = FakeBackend());

  testWidgets('shows the server totals per open status, not loaded counts', (
    tester,
  ) async {
    backend.on('GET /driver/tasks', serveTasks(mixed()));
    await signedIn(tester, backend);
    expect(find.byKey(summary), findsOneWidget);
    // 27 assigned although only 25 tasks are loaded.
    expect(countText(tester, 'ASSIGNED'), '27');
    expect(countText(tester, 'OUT_FOR_DELIVERY'), '3');
    expect(countText(tester, 'FAILED_DELIVERY'), '1');
    final reads = [
      for (final c in backend.calls)
        if (c.path == '/driver/tasks' && c.query['pageSize'] == '1') c.query,
    ];
    expect(reads, hasLength(3));
    expect(reads.map((q) => q['status']).toSet(), {
      'ASSIGNED',
      'OUT_FOR_DELIVERY',
      'FAILED_DELIVERY',
    });
    expect(reads.every((q) => q['page'] == '1'), isTrue);
    expect(backend.calls.where((c) => c.method != 'GET'), isEmpty);
  });

  testWidgets('the Refresh button reloads the totals too', (tester) async {
    final tasks = mixed();
    backend.on('GET /driver/tasks', (call) => serveTasks(tasks)(call));
    await signedIn(tester, backend);
    tasks.add(taskJson(40, status: 'FAILED_DELIVERY'));
    await tester.tap(find.byKey(const Key('tasks.reload')));
    await tester.pumpAndSettle();
    expect(countText(tester, 'FAILED_DELIVERY'), '2');
  });

  testWidgets('a failed totals read hides the summary; the list still shows', (
    tester,
  ) async {
    backend.on(
      'GET /driver/tasks',
      (call) => call.query['pageSize'] == '1'
          ? refuse(503)
          : serveTasks(mixed())(call),
    );
    await signedIn(tester, backend);
    expect(find.byKey(summary), findsNothing);
    expect(find.byKey(const ValueKey('task.p-0001')), findsOneWidget);
  });

  for (final code in ['en', 'ar']) {
    testWidgets('$code at 360dp and 130% text: summary, search and cards fit', (
      tester,
    ) async {
      tester.platformDispatcher.textScaleFactorTestValue = 1.3;
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      tester.view.physicalSize = const Size(720, 1600);
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      backend.on('GET /driver/tasks', serveTasks(mixed()));
      await signedIn(tester, backend, locale: Locale(code));
      expect(tester.takeException(), isNull);
      expect(find.byKey(summary), findsOneWidget);
      await tester.enterText(find.byKey(const Key('tasks.search')), '0001');
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      expect(
        tester.getSize(find.byKey(const Key('tasks.search'))).height,
        greaterThanOrEqualTo(48),
      );
    });
  }
}
