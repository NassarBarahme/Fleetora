import 'package:fleetora_core/fleetora_core.dart';
import 'package:fleetora_driver/features/search/search_scaffold.dart';
import 'package:fleetora_driver/features/tasks/task_row.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/fakes.dart';
import '../support/ui.dart';
import '../support/task_fixtures.dart';

/// Measured in `tool/perf/driver_perf_test.dart`; these keep the fixes.

Future<void> _signedIn(WidgetTester tester, FakeBackend backend) async {
  backend
    ..on('GET /driver/auth/me', (_) => ok(me()))
    ..on(
      'GET /driver/location/sharing',
      (_) => ok({'sharing': false, 'revision': 0}),
    )
    ..on(
      'GET /driver/tasks',
      serveTasks([for (var n = 1; n <= 40; n++) taskJson(n)]),
    );
  await pumpApp(tester, backend, MemoryTokens(Tokens.fromJson(tokenPair('1'))));
}

Future<List<String>> _requestsDuring(
  WidgetTester tester,
  FakeBackend backend,
  List<AppLifecycleState> states,
) async {
  final before = backend.calls.length;
  for (final state in states) {
    tester.binding.handleAppLifecycleStateChanged(state);
    await tester.pump();
  }
  await tester.pumpAndSettle();
  return backend.paths.sublist(before);
}

void main() {
  late FakeBackend backend;
  setUp(() => backend = FakeBackend());

  group('requests on resume', () {
    testWidgets('the notification shade or a system dialog sends nothing', (
      tester,
    ) async {
      await _signedIn(tester, backend);
      // Pulling the shade, a permission prompt: inactive, then resumed; the
      // app never left the screen.
      final sent = await _requestsDuring(tester, backend, [
        AppLifecycleState.inactive,
        AppLifecycleState.resumed,
      ]);
      expect(sent, isEmpty);
    });

    testWidgets('back from the background: the account and sharing once', (
      tester,
    ) async {
      await _signedIn(tester, backend);
      final sent = await _requestsDuring(tester, backend, [
        AppLifecycleState.inactive,
        AppLifecycleState.hidden,
        AppLifecycleState.paused,
        AppLifecycleState.hidden,
        AppLifecycleState.inactive,
        AppLifecycleState.resumed,
      ]);
      // The list is younger than 60 s (OD-151): not reloaded.
      expect(sent, ['GET /driver/auth/me', 'GET /driver/location/sharing']);
    });
  });

  testWidgets('moving the search cursor rebuilds no task card', (tester) async {
    await _signedIn(tester, backend);
    await openSearch(tester);
    await tester.enterText(find.byKey(const Key('tasks.search')), 'Recipient');
    await tester.pump(searchDebounce);
    await tester.pumpAndSettle();
    var cardBuilds = 0;
    debugOnRebuildDirtyWidget = (element, _) {
      if (element.widget is TaskRow) cardBuilds++;
    };
    addTearDown(() => debugOnRebuildDirtyWidget = null);
    final field = tester.widget<TextField>(
      find.byKey(const Key('tasks.search')),
    );
    for (var offset = 0; offset < 5; offset++) {
      field.controller!.selection = TextSelection.collapsed(offset: offset);
      await tester.pump();
    }
    expect(cardBuilds, 0);
    // Typing still searches (on the server, after the OD-176 debounce).
    await tester.enterText(find.byKey(const Key('tasks.search')), 'Street 20');
    await tester.pump(searchDebounce);
    await tester.pumpAndSettle();
    expect(find.byType(TaskRow), findsOneWidget);
  });
}
