import 'package:fleetora_driver/features/tasks/data/task.dart';
import 'package:fleetora_driver/features/tasks/task_launch.dart';
import 'package:flutter/material.dart';
import 'package:flutter/semantics.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/fakes.dart';
import '../support/task_fixtures.dart';
import 'parcel_number_test.dart' show legacy;
import 'task_details_test.dart' show openDetails;
import 'tasks_page_test.dart' show card, signedIn;

/// Owner redesign task: a task is a row inside one grouped surface, never a
/// box of its own: status dot, name 16 semibold, the place, a muted meta line
/// with the status in words and the shortened tracking number, the amount to
/// collect at the end.
Map<String, Object?> legacyTask(int n, {String amount = '0.00'}) => {
  ...taskJson(n, amount: amount),
  'trackingNumber': legacy,
};

Finder inRow(String parcelId, Finder matching) =>
    find.descendant(of: card(parcelId), matching: matching);

void main() {
  late FakeBackend backend;
  setUp(() => backend = FakeBackend());

  testWidgets('anatomy: name, address, status in words, shortened tracking '
      'number; no card per task', (tester) async {
    backend.on(
      'GET /driver/tasks',
      serveTasks([
        {...legacyTask(1), 'recipientName': 'Rana Odeh'},
        taskJson(2),
      ]),
    );
    await signedIn(tester, backend);
    expect(inRow('p-0001', find.text('Rana Odeh')), findsOneWidget);
    expect(inRow('p-0001', find.text('Assigned to driver')), findsOneWidget);
    final tracking = tester.widget<Text>(
      inRow('p-0001', find.byKey(const Key('taskRow.tracking'))),
    );
    expect(tracking.data, 'FL-D614…${legacy.substring(legacy.length - 4)}');
    expect(tracking.softWrap, isFalse);
    expect(inRow('p-0002', find.text('100 000 0002')), findsOneWidget);
    // Rows share one surface: no Card around a task.
    expect(
      find.ancestor(of: card('p-0001'), matching: find.byType(Card)),
      findsNothing,
    );
    expect(tester.getSize(card('p-0001')).height, greaterThanOrEqualTo(64));
  });

  testWidgets('every open status is in words; URGENT and HIGH are named', (
    tester,
  ) async {
    backend.on(
      'GET /driver/tasks',
      serveTasks([
        taskJson(1, status: 'OUT_FOR_DELIVERY', priority: 'URGENT'),
        taskJson(2, status: 'FAILED_DELIVERY', priority: 'HIGH'),
        taskJson(3, priority: 'NORMAL'),
      ]),
    );
    await signedIn(tester, backend);
    expect(inRow('p-0001', find.text('Out for delivery')), findsOneWidget);
    expect(inRow('p-0001', find.text('Urgent')), findsOneWidget);
    expect(inRow('p-0002', find.text('Delivery failed')), findsOneWidget);
    expect(inRow('p-0002', find.text('High')), findsOneWidget);
    expect(
      inRow('p-0003', find.byKey(const Key('taskRow.priority'))),
      findsNothing,
    );
  });

  testWidgets('COD: the server amount at the end; nothing without COD; one '
      'TalkBack stop with the amount in words', (tester) async {
    final semantics = tester.ensureSemantics();
    backend.on(
      'GET /driver/tasks',
      serveTasks([taskJson(1, amount: '480.00'), taskJson(2)]),
    );
    await signedIn(tester, backend);
    expect(inRow('p-0001', find.text('480 ₪')), findsOneWidget);
    expect(inRow('p-0002', find.byKey(const Key('taskRow.cod'))), findsNothing);
    final node = tester.getSemantics(card('p-0001'));
    expect(node.label, contains('480 shekels'));
    expect(node.label, contains('Recipient 1'));
    expect(node.getSemanticsData().hasAction(SemanticsAction.tap), isTrue);
    semantics.dispose();
  });

  testWidgets('a final status offers no call or route', (tester) async {
    expect(
      canCallRecipient(Task.fromJson(taskJson(1, status: 'DELIVERED'))),
      isFalse,
    );
    expect(
      canWhatsApp(Task.fromJson(taskJson(1, status: 'DELIVERED'))),
      isFalse,
    );
    expect(canWhatsApp(Task.fromJson(taskJson(1))), isTrue);
    expect(canCallRecipient(Task.fromJson(taskJson(1))), isTrue);
  });

  for (final code in ['en', 'ar']) {
    for (final width in [360.0, 411.0]) {
      testWidgets('$code at ${width.toInt()}dp and 200% text: rows fit', (
        tester,
      ) async {
        tester.platformDispatcher.textScaleFactorTestValue = 2;
        addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
        tester.view.physicalSize = Size(width * 2, 1600);
        tester.view.devicePixelRatio = 2;
        addTearDown(tester.view.reset);
        backend.on(
          'GET /driver/tasks',
          serveTasks([
            {
              ...legacyTask(1, amount: '1250.75'),
              'status': 'OUT_FOR_DELIVERY',
              'priority': 'URGENT',
            },
          ]),
        );
        await signedIn(tester, backend, locale: Locale(code));
        expect(tester.takeException(), isNull);
        expect(card('p-0001'), findsOneWidget);
      });
    }
  }

  group('task details', () {
    testWidgets('the full number is selectable and can be copied', (
      tester,
    ) async {
      final copied = <String>[];
      tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        SystemChannels.platform,
        (call) async {
          if (call.method == 'Clipboard.setData') {
            copied.add((call.arguments as Map)['text'] as String);
          }
          return null;
        },
      );
      addTearDown(
        () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
          SystemChannels.platform,
          null,
        ),
      );
      await openDetails(tester, backend, {
        ...parcelJson(7, status: 'ASSIGNED'),
        'trackingNumber': legacy,
      });
      final header = tester.widget<SelectableText>(
        find.byKey(const Key('details.tracking')),
      );
      expect(header.data, legacy);
      expect(header.textDirection, TextDirection.ltr);
      expect(header.maxLines, 1);
      final copy = find.byKey(const Key('details.copyTracking'));
      expect(tester.getSize(copy).height, greaterThanOrEqualTo(48));
      await tester.tap(copy);
      await tester.pump();
      expect(copied, [legacy]);
      expect(find.text('Tracking number copied'), findsOneWidget);
    });
  });
}
