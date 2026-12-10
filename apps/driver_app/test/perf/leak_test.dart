import 'package:fleetora_core/fleetora_core.dart';
import 'package:fleetora_driver/core/session/driver_session.dart';
import 'package:fleetora_driver/features/location/sharing_controller.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import '../location/location_fakes.dart';
import '../support/fakes.dart';
import '../support/task_fixtures.dart';
import '../tasks/task_details_test.dart' show overrides;

/// Leak checks without a package: Flutter reports every ChangeNotifier
/// (text and scroll controllers, focus nodes, notifiers), TextPainter,
/// AppLifecycleListener and similar object it creates and disposes in debug
/// builds. After a full walk through the app and unmounting it, nothing the
/// walk created may be left. Timers are checked by flutter_test itself: a
/// timer still pending after the tree is gone fails the test.
class _Allocations {
  _Allocations() {
    FlutterMemoryAllocations.instance.addListener(_on);
  }
  final _live = <Object, String>{};

  /// Objects the framework or the test binding keep for their own lifetime,
  /// never the app's. `_InputBorderGap`: Flutter 3.47.7 leaves one per text
  /// field even in a bare `TextField` test (checked with a framework-only
  /// probe), so it is not something the app can dispose.
  static bool _framework(Object object, String stack) =>
      object is RestorationManager ||
      object is RestorationBucket ||
      '${object.runtimeType}' == '_InputBorderGap' ||
      stack.contains('debugShowWidgetInspectorOverrideNotifier');

  void _on(ObjectEvent event) {
    if (event is ObjectCreated) {
      final stack = StackTrace.current.toString();
      if (!_framework(event.object, stack)) {
        _live[event.object] = '${event.library} ${event.object.runtimeType}';
      }
    } else if (event is ObjectDisposed) {
      _live.remove(event.object);
    }
  }

  /// What is still alive of what was created until now.
  Map<Object, String> snapshot() => Map.of(_live);

  /// Of [before], what is still not disposed.
  List<String> leaked(Map<Object, String> before) => [
    for (final entry in before.entries)
      if (_live.containsKey(entry.key)) entry.value,
  ];

  void close() => FlutterMemoryAllocations.instance.removeListener(_on);
}

/// Unmounts the app and returns what the walk left undisposed.
Future<List<String>> _unmount(
  WidgetTester tester,
  ProviderContainer container, [
  _Allocations? allocations,
]) async {
  final before = allocations?.snapshot() ?? const {};
  await tester.pumpWidget(const SizedBox());
  container.dispose();
  await tester.pumpAndSettle();
  return allocations?.leaked(before) ?? const [];
}

void main() {
  late FakeBackend backend;
  setUp(() => backend = FakeBackend());

  testWidgets('a full walk leaves no undisposed controller, notifier or '
      'painter', (tester) async {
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
    final allocations = _Allocations();
    addTearDown(allocations.close);
    backend
      ..on('GET /driver/auth/me', (_) => ok(me()))
      ..on(
        'GET /driver/location/sharing',
        (_) => ok({'sharing': false, 'revision': 0}),
      )
      ..on(
        'GET /driver/tasks',
        serveTasks([
          for (var n = 1; n <= 30; n++)
            taskJson(n, status: 'OUT_FOR_DELIVERY', amount: '12.50'),
        ]),
      )
      ..on(
        'GET /driver/parcels/p-0001',
        (_) => ok(parcelJson(1, status: 'OUT_FOR_DELIVERY')),
      )
      ..on('POST /driver/auth/logout', (_) => ok(null));
    final container = await pumpApp(
      tester,
      backend,
      MemoryTokens(Tokens.fromJson(tokenPair('1'))),
      overrides: overrides,
    );
    // Tasks: search, clear, refresh, scroll to the next page.
    await tester.enterText(find.byKey(const Key('tasks.search')), 'Street 1');
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('tasks.search.clear')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('tasks.reload')));
    await tester.pumpAndSettle();
    final list = find.byWidgetPredicate(
      (w) => w is Scrollable && w.axisDirection == AxisDirection.down,
    );
    await tester.fling(list.first, const Offset(0, -6000), 3000);
    await tester.pumpAndSettle();
    await tester.fling(list.first, const Offset(0, 6000), 3000);
    await tester.pumpAndSettle();
    // Details, the copy toast, the confirm dialog and the reason sheet.
    await tester.tap(find.byKey(const ValueKey('task.p-0001')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Record failed delivery'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('failReason.note')), 'Note');
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Cancel').last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Cancel').last);
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('details.copyTracking')));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Close'));
    await tester.pumpAndSettle();
    await tester.tap(find.byType(BackButtonIcon));
    await tester.pumpAndSettle();
    // Profile, then sign out to the sign-in screen.
    await tester.tap(find.text('Profile').last);
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Log out'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Log out'));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('login.phone')), findsOneWidget);
    expect(await _unmount(tester, container, allocations), isEmpty);
  });

  testWidgets('the sign-in countdown timer ends with the screen', (
    tester,
  ) async {
    backend.on(
      'POST /driver/auth/signin',
      (_) => refuse(429, code: 'RATE_LIMITED', retryAfterSeconds: 60),
    );
    final container = await pumpApp(tester, backend, MemoryTokens());
    await tester.enterText(find.byKey(const Key('login.phone')), '0599100202');
    await tester.enterText(find.byKey(const Key('login.password')), 'secret');
    await tester.tap(find.byKey(const Key('login.submit')));
    await tester.pumpAndSettle();
    // The countdown runs (Sign in is locked) ...
    expect(
      tester
          .widget<FleetoraButton>(find.byKey(const Key('login.submit')))
          .onPressed,
      isNull,
    );
    // ... and is cancelled when the screen goes away; flutter_test fails
    // the test if a timer is still pending.
    await _unmount(tester, container);
  });

  test('disposing the app while sharing ends the timer and the location '
      'stream', () async {
    final harness = SharingHarness();
    final server = SharingServer(backend)..install();
    backend.on('GET /driver/auth/me', (_) => ok(me()));
    final container = testContainer(
      backend,
      MemoryTokens(Tokens.fromJson(tokenPair('1'))),
      overrides: harness.overrides,
    );
    await container.read(sessionProvider.future);
    final controller = container.read(sharingProvider.notifier);
    await controller.start();
    expect(server.sharing, isTrue);
    expect(harness.source.listening, isTrue);
    expect(harness.timers.single.isActive, isTrue);
    container.dispose();
    expect(harness.source.cancelled, isTrue);
    expect(harness.timers.single.isActive, isFalse);
  });
}
