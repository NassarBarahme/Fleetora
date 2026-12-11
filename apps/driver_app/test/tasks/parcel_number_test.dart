import 'package:fleetora_core/fleetora_core.dart';
import 'package:fleetora_driver/features/tasks/data/tasks_repository.dart';
import 'package:fleetora_driver/features/tasks/parcel_number.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/fakes.dart';
import '../support/task_fixtures.dart';
import 'task_details_test.dart' show openDetails;

const _path = '/driver/parcels/p-0007';

/// A legacy number exactly as the seed and older parcels store it; the web
/// shows it unchanged (frontend/lib/tracking-number.ts).
const legacy = 'FL-D614F96025324A348B740B9CF4B2DA4B';

Map<String, Object?> detail(
  String status, {
  String? tracking = '1000000007',
  String amount = '0.00',
}) => {
  ...parcelJson(7, status: status),
  'trackingNumber': tracking,
  'amountToCollect': amount,
};

/// The tracking number as embedded in a sentence: isolated left-to-right
/// between U+2066 and U+2069 (spelled out, not via the code under test).
String isolated(String text) =>
    '${String.fromCharCodes([0x2066])}$text${String.fromCharCodes([0x2069])}';

void main() {
  group('the same number and format as the web (OD-27, frontend/lib/tracking-number.ts)', () {
    test('10-digit numbers group 3-3-4; anything else is shown unchanged', () {
      expect(trackingNumberText('1000000007'), '100 000 0007');
      expect(trackingNumberText(legacy), legacy);
      expect(trackingNumberText('0123456789'), '0123456789');
    });

    test('parcelNumberLine: the glossary label, the number isolated LTR, nothing without a number', () {
      String en(String key) =>
          key == 'tasks_tracking' ? 'Tracking number' : key;
      String ar(String key) => key == 'tasks_tracking' ? 'رقم التتبع' : key;
      expect(
        parcelNumberLine('1000000007', en),
        'Tracking number: ${isolated('100 000 0007')}',
      );
      expect(parcelNumberLine(legacy, ar), 'رقم التتبع: ${isolated(legacy)}');
      expect(parcelNumberLine(null, en), isNull);
    });
  });

  group('every driver surface shows the number', () {
    late FakeBackend backend;
    setUp(() => backend = FakeBackend());

    testWidgets(
      'a legacy number is shown whole and selectable on the details, LTR',
      (tester) async {
        await openDetails(
          tester,
          backend,
          detail('ASSIGNED', tracking: legacy),
        );
        // Details show it whole and selectable; the card shortens it in the
        // middle (OD-153, task_card_test.dart).
        final header = tester.widget<SelectableText>(
          find.byKey(const Key('details.tracking')),
        );
        expect(header.data, legacy);
        expect(header.textDirection, TextDirection.ltr);
        // One line under the title (OD-166) that scrolls sideways: the whole
        // value is kept and selectable, never shortened.
        expect(header.maxLines, 1);
      },
    );

    testWidgets('Start delivery and Confirm delivery dialogs name the parcel', (
      tester,
    ) async {
      await openDetails(tester, backend, detail('ASSIGNED'));
      await tester.tap(find.text('Start delivery'));
      await tester.pumpAndSettle();
      expect(
        find.descendant(
          of: find.byType(AlertDialog),
          matching: find.textContaining(
            'Tracking number: ${isolated('100 000 0007')}',
          ),
        ),
        findsOneWidget,
      );
    });

    testWidgets('the failed-delivery sheet names the parcel', (tester) async {
      await openDetails(tester, backend, detail('OUT_FOR_DELIVERY'));
      await tester.tap(find.text('Record failed delivery'));
      await tester.pumpAndSettle();
      expect(
        find.text('Tracking number: ${isolated('100 000 0007')}'),
        findsOneWidget,
      );
    });

    testWidgets('an error notice and the success toast name the parcel', (
      tester,
    ) async {
      await openDetails(tester, backend, detail('ASSIGNED'));
      backend.on(
        'POST $_path/start-delivery',
        (_) => refuse(409, code: 'INVALID_TRANSITION'),
      );
      await tester.tap(find.text('Start delivery'));
      await tester.pumpAndSettle();
      await tester.tap(
        find.descendant(
          of: find.byType(AlertDialog),
          matching: find.widgetWithText(FleetoraButton, 'Start delivery'),
        ),
      );
      await tester.pumpAndSettle();
      expect(
        find.descendant(
          of: find.byKey(const Key('details.actionNotice')),
          matching: find.textContaining(
            'Tracking number: ${isolated('100 000 0007')}',
          ),
        ),
        findsOneWidget,
      );

      backend.on(
        'POST $_path/start-delivery',
        (_) => ok(detail('OUT_FOR_DELIVERY')),
      );
      await tester.tap(find.text('Start delivery'));
      await tester.pumpAndSettle();
      await tester.tap(
        find.descendant(
          of: find.byType(AlertDialog),
          matching: find.widgetWithText(FleetoraButton, 'Start delivery'),
        ),
      );
      await tester.pumpAndSettle();
      expect(
        find.textContaining(
          'Delivery started. Tracking number: ${isolated('100 000 0007')}',
        ),
        findsOneWidget,
      );
    });

    testWidgets(
      'Arabic: "رقم التتبع" with the number kept LTR inside RTL text',
      (tester) async {
        await openDetails(
          tester,
          backend,
          detail('ASSIGNED', tracking: legacy),
          locale: const Locale('ar'),
        );
        await tester.tap(find.text('بدء التوصيل'));
        await tester.pumpAndSettle();
        expect(
          find.textContaining('رقم التتبع: ${isolated(legacy)}'),
          findsOneWidget,
        );
      },
    );

    testWidgets('no number: no line is invented (the web shows "—")', (
      tester,
    ) async {
      await openDetails(tester, backend, detail('ASSIGNED', tracking: null));
      await tester.tap(find.text('Start delivery'));
      await tester.pumpAndSettle();
      expect(find.textContaining('Tracking number:'), findsNothing);
    });
  });

  test(
    'the sample data includes a legacy number like the seeded parcels',
    () async {
      final page = await MockTasksRepository().listTasks(pageSize: 100);
      expect(
        page.items.map((t) => t.trackingNumber),
        contains(startsWith('FL-')),
      );
    },
  );
}
