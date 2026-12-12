// Host-side performance measurements of the driver app (not run by CI).
//
//   flutter test tool/perf/driver_perf_test.dart
//
// These run in the Dart VM of `flutter test` (JIT, no GPU raster), so the
// numbers compare builds of this app with each other; they are not phone
// timings. Each test prints one `PERF` line and asserts nothing on time.
import 'dart:io';

import 'package:fleetora_core/fleetora_core.dart';
import 'package:fleetora_driver/core/networking/resilience.dart';
import 'package:fleetora_driver/features/tasks/task_row.dart';
import 'package:fleetora_driver/features/tasks/tasks_page.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../test/support/fakes.dart';
import '../../test/support/task_fixtures.dart';

final _tasks = [
  for (var n = 1; n <= 200; n++)
    taskJson(
      n,
      status: n.isEven ? 'OUT_FOR_DELIVERY' : 'ASSIGNED',
      priority: n % 7 == 0 ? 'URGENT' : 'NORMAL',
      amount: n % 3 == 0 ? '$n.50' : '0.00',
    ),
];

void _report(String name, Map<String, Object> values) => debugPrint(
  'PERF $name ${values.entries.map((e) => '${e.key}=${e.value}').join(' ')}',
);

double _ms(Duration d) => d.inMicroseconds / 1000;

String _stats(List<double> samples) {
  final sorted = [...samples]..sort();
  double at(double q) => sorted[((sorted.length - 1) * q).round()];
  final mean = sorted.reduce((a, b) => a + b) / sorted.length;
  return 'n=${sorted.length} mean=${mean.toStringAsFixed(2)}ms '
      'p50=${at(.5).toStringAsFixed(2)}ms p90=${at(.9).toStringAsFixed(2)}ms '
      'max=${sorted.last.toStringAsFixed(2)}ms';
}

Future<void> _signedIn(WidgetTester tester, FakeBackend backend) async {
  backend.on('GET /driver/auth/me', (_) => ok(me()));
  backend.on('GET /driver/tasks', serveTasks(_tasks));
  backend.on(
    'GET /driver/location/sharing',
    (_) => ok({'sharing': false, 'revision': 0}),
  );
  await pumpApp(
    tester,
    backend,
    MemoryTokens(Tokens.fromJson(tokenPair('1'))),
    settle: false,
  );
}

final _list = find.byWidgetPredicate(
  (w) => w is Scrollable && w.axisDirection == AxisDirection.down,
);

/// Scrolls until all 200 tasks are loaded (8 pages of 25).
Future<void> _loadAll(WidgetTester tester) async {
  for (
    var i = 0;
    i < 400 && find.byKey(const ValueKey('task.p-0200')).evaluate().isEmpty;
    i++
  ) {
    await tester.drag(_list.first, const Offset(0, -600));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
  }
  expect(find.byKey(const ValueKey('task.p-0200')), findsOneWidget);
}

void main() {
  setUp(() {
    debugOnRebuildDirtyWidget = null;
  });

  testWidgets('first frame and time to first tasks (mocked repository)', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1080, 2400);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    final backend = FakeBackend();
    final watch = Stopwatch()..start();
    await _signedIn(tester, backend);
    final firstFrame = watch.elapsed;
    var frames = 1;
    while (find.byType(TaskRow).evaluate().isEmpty && frames < 200) {
      await tester.pump(const Duration(milliseconds: 16));
      frames++;
    }
    final firstTasks = watch.elapsed;
    _report('startup', {
      'firstFrame': '${_ms(firstFrame).toStringAsFixed(1)}ms',
      'firstTasks': '${_ms(firstTasks).toStringAsFixed(1)}ms',
      'framesToTasks': frames,
      'requests': backend.calls.length,
      'paths': backend.paths.join(','),
    });
  });

  testWidgets('frame times scrolling 200 tasks', (tester) async {
    tester.view.physicalSize = const Size(1080, 2400);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    final backend = FakeBackend();
    await _signedIn(tester, backend);
    await tester.pumpAndSettle();
    await _loadAll(tester);
    // Back to the top, then measure a full scroll down and up again.
    await tester.fling(_list.first, const Offset(0, 100000), 20000);
    await tester.pumpAndSettle();
    final samples = <double>[];
    for (var i = 0; i < 120; i++) {
      await tester.drag(_list.first, Offset(0, i < 60 ? -300 : 300));
      final watch = Stopwatch()..start();
      await tester.pump();
      samples.add(_ms(watch.elapsed));
    }
    await tester.pumpAndSettle();
    _report('scroll200', {'frames': _stats(samples)});
  });

  testWidgets('rebuilds of task cards on small state changes', (tester) async {
    tester.view.physicalSize = const Size(1080, 2400);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    final backend = FakeBackend();
    await _signedIn(tester, backend);
    await tester.pumpAndSettle();
    final container = ProviderScope.containerOf(
      tester.element(find.byType(TasksPage, skipOffstage: false)),
    );
    var cardBuilds = 0;
    debugOnRebuildDirtyWidget = (element, builtOnce) {
      if (element.widget is TaskRow) cardBuilds++;
    };
    addTearDown(() => debugOnRebuildDirtyWidget = null);
    final visibleCards = find.byType(TaskRow).evaluate().length;

    Future<int> count(Future<void> Function() change) async {
      cardBuilds = 0;
      await change();
      return cardBuilds;
    }

    final offline = await count(() async {
      container.read(connectivityProvider.notifier).unreachable();
      await tester.pump();
      await tester.pumpAndSettle();
      container.read(connectivityProvider.notifier).reachable();
      await tester.pumpAndSettle();
    });
    final toast = await count(() async {
      await tester.tap(find.byKey(const Key('tasks.reload')));
      await tester.pumpAndSettle();
    });
    final searchFocus = await count(() async {
      await tester.tap(find.byKey(const Key('tasks.search')));
      await tester.pumpAndSettle();
    });
    _report('rebuilds', {
      'visibleCards': visibleCards,
      'offlineBannerOnOff': offline,
      'refresh': toast,
      'searchFocus': searchFocus,
    });
  });

  testWidgets('memory and widgets after 30 refreshes', (tester) async {
    tester.view.physicalSize = const Size(1080, 2400);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    final backend = FakeBackend();
    await _signedIn(tester, backend);
    await tester.pumpAndSettle();
    int elements() => find.byWidgetPredicate((_) => true).evaluate().length;
    // Warm-up refresh so lazy one-time allocations are not counted.
    await tester.tap(find.byKey(const Key('tasks.reload')));
    await tester.pumpAndSettle();
    final rssBefore = ProcessInfo.currentRss;
    final elementsBefore = elements();
    final callsBefore = backend.calls.length;
    for (var i = 0; i < 30; i++) {
      await tester.tap(find.byKey(const Key('tasks.reload')));
      await tester.pumpAndSettle();
    }
    final rssAfter = ProcessInfo.currentRss;
    _report('refresh30', {
      'rssDeltaKB': (rssAfter - rssBefore) ~/ 1024,
      'elementsBefore': elementsBefore,
      'elementsAfter': elements(),
      'requestsPerRefresh': (backend.calls.length - callsBefore) / 30,
    });
  });

  testWidgets('requests on resume and on a double refresh', (tester) async {
    final backend = FakeBackend();
    await _signedIn(tester, backend);
    await tester.pumpAndSettle();
    Future<List<String>> during(Future<void> Function() action) async {
      final before = backend.calls.length;
      await action();
      await tester.pumpAndSettle();
      return backend.paths.sublist(before);
    }

    final binding = tester.binding;
    // Notification shade or a system dialog: inactive, then resumed.
    final shade = await during(() async {
      binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
      await tester.pump();
      binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    });
    // Home and back within the 60 s foreground refresh age.
    final home = await during(() async {
      for (final state in [
        AppLifecycleState.inactive,
        AppLifecycleState.hidden,
        AppLifecycleState.paused,
      ]) {
        binding.handleAppLifecycleStateChanged(state);
        await tester.pump();
      }
      for (final state in [
        AppLifecycleState.hidden,
        AppLifecycleState.inactive,
        AppLifecycleState.resumed,
      ]) {
        binding.handleAppLifecycleStateChanged(state);
        await tester.pump();
      }
    });
    final doubleRefresh = await during(() async {
      await tester.tap(find.byKey(const Key('tasks.reload')));
      await tester.tap(find.byKey(const Key('tasks.reload')));
    });
    _report('requests', {
      'shadeResume': '${shade.length}[${shade.join(',')}]',
      'homeResume': '${home.length}[${home.join(',')}]',
      'doubleRefresh': '${doubleRefresh.length}',
    });
  });
}
