import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/fakes.dart';
import '../support/task_fixtures.dart';
import 'tasks_page_test.dart' show clock, signedIn, taskCalls, taskList;

/// OD-151: the Tasks list reloads page 1 on pull-to-refresh and when the app
/// returns to the foreground with a list older than 60 s. A refresh is only
/// a read: it never sends or replays a write.
Future<void> background(WidgetTester tester) async {
  for (final state in [
    AppLifecycleState.inactive,
    AppLifecycleState.hidden,
    AppLifecycleState.paused,
  ]) {
    tester.binding.handleAppLifecycleStateChanged(state);
  }
  await tester.pump();
}

Future<void> foreground(WidgetTester tester) async {
  for (final state in [
    AppLifecycleState.hidden,
    AppLifecycleState.inactive,
    AppLifecycleState.resumed,
  ]) {
    tester.binding.handleAppLifecycleStateChanged(state);
  }
  await tester.pumpAndSettle();
}

/// Page 1 of the All list (Tasks shares it with Home).
int firstPageReads(FakeBackend backend) =>
    taskCalls(backend)
        .where((c) => c.query['page'] == '1' && !c.query.containsKey('status'))
        .length;

void main() {
  late FakeBackend backend;
  setUp(() => backend = FakeBackend());
  tearDown(() => clock.first = DateTime.utc(2026, 12, 8, 10));

  testWidgets('back in the foreground within 60 s: no reload', (tester) async {
    backend.on('GET /driver/tasks', serveTasks([taskJson(1)]));
    await signedIn(tester, backend);
    expect(firstPageReads(backend), 1);
    await background(tester);
    clock.first = DateTime.utc(2026, 12, 8, 10, 0, 59);
    await foreground(tester);
    expect(firstPageReads(backend), 1);
  });

  testWidgets('back in the foreground after 60 s: reloads page 1 once', (
    tester,
  ) async {
    backend.on('GET /driver/tasks', serveTasks([taskJson(1)]));
    await signedIn(tester, backend);
    await background(tester);
    clock.first = DateTime.utc(2026, 12, 8, 10, 1, 1);
    await foreground(tester);
    expect(firstPageReads(backend), 2);
    // The reload reset the clock: an immediate second return does nothing.
    await background(tester);
    await foreground(tester);
    expect(firstPageReads(backend), 2);
    expect(backend.calls.where((c) => c.method != 'GET'), isEmpty);
  });

  testWidgets('pull-to-refresh reads page 1 once and sends no write', (
    tester,
  ) async {
    backend.on('GET /driver/tasks', serveTasks([taskJson(1), taskJson(2)]));
    await signedIn(tester, backend);
    await tester.fling(taskList, const Offset(0, 400), 1000);
    await tester.pumpAndSettle();
    expect(firstPageReads(backend), 2);
    expect(backend.calls.where((c) => c.method != 'GET'), isEmpty);
    expect(find.byKey(const ValueKey('task.p-0002')), findsOneWidget);
  });
}
