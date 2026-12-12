import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/a11y_walk.dart';
import '../support/fakes.dart';
import '../support/task_fixtures.dart';
import 'tasks_page_test.dart' show card, signedIn;

/// Owner report from the phone: search shows no results while the keyboard
/// is open. Reproduced on a 360x800 dp phone with a 300 dp keyboard and a
/// server that answers the search after a delay, like a real network.
void main() {
  testWidgets('results of a slow search are visible above the open keyboard', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1080, 2400);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    final backend = FakeBackend();
    final serve = serveTasks([
      for (var n = 1; n <= 6; n++) taskJson(n, recipientName: 'Driver task $n'),
      taskJson(7, recipientName: 'Rana Odeh'),
    ]);
    backend.on('GET /driver/tasks', (call) async {
      if (call.query['q'] != null) {
        await Future<void>.delayed(const Duration(milliseconds: 600));
      }
      return serve(call);
    });
    await signedIn(tester, backend);
    // The Tasks tab holds the search entry.
    if (find.byKey(const Key('tasks.searchToggle')).evaluate().isEmpty) {
      await tester.tap(find.byKey(const Key('shell.nav.1')));
      await tester.pumpAndSettle();
    }
    await tester.tap(find.byKey(const Key('tasks.searchToggle')));
    await tester.pumpAndSettle();
    // The keyboard opens over the bottom 300 dp.
    tester.view.viewInsets = const FakeViewPadding(bottom: 900);
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('tasks.search')), 'Rana');
    await tester.pump(const Duration(milliseconds: 700));
    await tester.pump(const Duration(milliseconds: 700));
    await tester.pumpAndSettle();

    final result = card('p-0007');
    expect(result.hitTestable(), findsOneWidget);
    final top = tester.getTopLeft(result).dy;
    // Its first line starts above the keyboard's top edge (800 - 300).
    expect(top + 24, lessThan(500));
    expect(card('p-0001'), findsNothing);
  });

  for (final code in ['ar', 'en']) {
    for (final width in [360.0, 411.0]) {
      testWidgets('$code at ${width.toInt()}dp, 200% text and the keyboard '
          'open: results fit and the TalkBack walk passes', (tester) async {
        final semantics = tester.ensureSemantics();
        tester.platformDispatcher.textScaleFactorTestValue = 2;
        addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
        tester.view.physicalSize = Size(width * 3, 2400);
        tester.view.devicePixelRatio = 3;
        addTearDown(tester.view.reset);
        final backend = FakeBackend();
        backend.on(
          'GET /driver/tasks',
          serveTasks([
            taskJson(1, recipientName: 'Rana Odeh', amount: '1250.75'),
            taskJson(2, recipientName: 'Rana Khalil', priority: 'URGENT'),
          ]),
        );
        await signedIn(tester, backend, locale: Locale(code));
        await tester.tap(find.byKey(const Key('tasks.searchToggle')));
        await tester.pumpAndSettle();
        tester.view.viewInsets = const FakeViewPadding(bottom: 900);
        await tester.enterText(find.byKey(const Key('tasks.search')), 'Rana');
        await tester.pump(const Duration(milliseconds: 300));
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
        expect(card('p-0001').hitTestable(), findsOneWidget);
        await expectAccessible(tester, 'search');
        semantics.dispose();
      });
    }
  }
}
