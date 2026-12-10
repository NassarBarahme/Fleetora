import 'package:fleetora_core/fleetora_core.dart';
import 'package:fleetora_driver/core/widgets/a11y.dart';
import 'package:fleetora_driver/features/tasks/tracking_number_text.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/fakes.dart';
import '../support/task_fixtures.dart';
import 'parcel_number_test.dart' show legacy;
import 'task_details_test.dart' show openDetails;
import 'tasks_page_test.dart' show card, signedIn;

/// OD-153: the driver's card reads recipient → address → status and COD →
/// tracking number (tertiary, one line, middle ellipsis for the long form).
Map<String, Object?> legacyTask(int n, {String amount = '0.00'}) => {
  ...taskJson(n, amount: amount),
  'trackingNumber': legacy,
};

Finder inCard(String parcelId, Finder matching) =>
    find.descendant(of: card(parcelId), matching: matching);

void main() {
  late FakeBackend backend;
  setUp(() => backend = FakeBackend());

  group('tracking number on the card (OD-153)', () {
    testWidgets('a long FL- number is one line, ellipsized in the middle, '
        'LTR, with the full value announced', (tester) async {
      tester.view.physicalSize = const Size(720, 1600);
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      backend.on('GET /driver/tasks', serveTasks([legacyTask(1)]));
      await signedIn(tester, backend);
      final finder = inCard(
        'p-0001',
        find.byKey(const Key('taskCard.tracking')),
      );
      final text = tester.widget<Text>(finder);
      final shown = text.data!;
      expect(text.maxLines, 1);
      expect(text.softWrap, isFalse);
      expect(text.textDirection, TextDirection.ltr);
      expect(shown, isNot(legacy));
      expect(shown, startsWith('FL-'));
      expect(shown, contains('…'));
      expect(legacy.endsWith(shown.split('…').last), isTrue);
      final size = tester.getSize(finder);
      final style = text.style!;
      expect(style.fontSize, 12);
      expect(style.color, FleetoraColors.mutedForeground);
      expect(style.fontFeatures, contains(const FontFeature.tabularFigures()));
      // One line: no taller than the line height of its style.
      expect(size.height, lessThan(style.fontSize! * 2));
      expect(
        tester.getSemantics(finder).label,
        // The full value, read character by character (left to right).
        contains('Tracking number ${spellOut(legacy)}'),
      );
    });

    testWidgets('a 3-3-4 number is shown in full', (tester) async {
      backend.on('GET /driver/tasks', serveTasks([taskJson(1)]));
      await signedIn(tester, backend);
      final text = tester.widget<Text>(
        inCard('p-0001', find.byKey(const Key('taskCard.tracking'))),
      );
      expect(text.data, '100 000 0001');
    });

    test('middleEllipsis keeps the prefix and the tail', () {
      expect(middleEllipsis(legacy, 12), 'FL-D61…B2DA4B');
      expect(middleEllipsis(legacy, legacy.length), legacy);
    });
  });

  testWidgets(
    'hierarchy: recipient, address, status, COD, then the tracking number',
    (tester) async {
      backend.on(
        'GET /driver/tasks',
        serveTasks([
          {
            ...taskJson(
              1,
              status: 'OUT_FOR_DELIVERY',
              amount: '480.00',
              recipientName: 'Rana Odeh',
            ),
          },
        ]),
      );
      await signedIn(tester, backend);
      double top(Finder f) => tester.getTopLeft(inCard('p-0001', f)).dy;
      final name = top(find.text('Rana Odeh'));
      final address = top(find.text('Nablus, Rafidia Street 1'));
      final status = top(find.byType(StatusBadge));
      final cod = top(find.byKey(const Key('taskCard.cod')));
      final tracking = top(find.byKey(const Key('taskCard.tracking')));
      expect(name, lessThan(address));
      expect(address, lessThan(status));
      expect(status, lessThan(cod));
      expect(cod, lessThan(tracking));
      final title = tester.widget<Text>(
        inCard('p-0001', find.text('Rana Odeh')),
      );
      expect(title.style?.fontWeight, FontWeight.w600);
    },
  );

  testWidgets('the COD line appears only when there is an amount to collect', (
    tester,
  ) async {
    backend.on(
      'GET /driver/tasks',
      serveTasks([taskJson(1, amount: '480.00'), taskJson(2)]),
    );
    await signedIn(tester, backend);
    final cod = inCard('p-0001', find.byKey(const Key('taskCard.cod')));
    expect(cod, findsOneWidget);
    expect(find.descendant(of: cod, matching: find.text('480 ₪')), findsOne);
    expect(
      find.descendant(of: cod, matching: find.text('COD: ')),
      findsOneWidget,
    );
    final amount = tester.widget<Text>(
      find.descendant(of: cod, matching: find.text('480 ₪')),
    );
    expect(amount.textDirection, TextDirection.ltr);
    expect(amount.style?.color, FleetoraColors.navy);
    expect(
      inCard('p-0002', find.byKey(const Key('taskCard.cod'))),
      findsNothing,
    );
  });

  testWidgets('status chips sit in one horizontally scrolling row', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(720, 1600);
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    backend.on('GET /driver/tasks', serveTasks([taskJson(1)]));
    await signedIn(tester, backend, locale: const Locale('ar'));
    final chips = find.byType(ChoiceChip);
    final tops = {
      for (final chip in tester.widgetList(chips))
        tester.getTopLeft(find.byWidget(chip)).dy,
    };
    expect(tops, hasLength(1));
    final scrollable = find.ancestor(
      of: find.byKey(const Key('tasks.filter.ALL')),
      matching: find.byType(Scrollable),
    );
    expect(
      tester.widget<Scrollable>(scrollable.first).axisDirection,
      AxisDirection.left, // RTL: starts at the right.
    );
    final all = tester.widget<ChoiceChip>(
      find.byKey(const Key('tasks.filter.ALL')),
    );
    final other = tester.widget<ChoiceChip>(
      find.byKey(const Key('tasks.filter.ASSIGNED')),
    );
    expect(all.selected, isTrue);
    expect(all.showCheckmark, isTrue);
    expect(all.selectedColor, isNot(other.backgroundColor));
  });

  for (final (code, cod) in [('en', 'COD: '), ('ar', 'التحصيل: ')]) {
    testWidgets('$code at 360dp and 130% text: card and header fit', (
      tester,
    ) async {
      tester.platformDispatcher.textScaleFactorTestValue = 1.3;
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      tester.view.physicalSize = const Size(720, 1600);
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
      expect(inCard('p-0001', find.text(cod)), findsOneWidget);
      final tracking = tester.widget<Text>(
        inCard('p-0001', find.byKey(const Key('taskCard.tracking'))),
      );
      expect(tracking.data, contains('…'));
      // The sharing row is one line: its action sits beside the state.
      final state = tester.getCenter(find.byKey(const Key('sharing.state')));
      final action = find.byWidgetPredicate(
        (w) =>
            w.key == const Key('sharing.start') ||
            w.key == const Key('sharing.check') ||
            w.key == const Key('sharing.stop'),
      );
      expect((tester.getCenter(action).dy - state.dy).abs(), lessThan(4));
      expect(tester.getSize(action).height, greaterThanOrEqualTo(48));
    });
  }

  group('task details (OD-153)', () {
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
      final copy = find.byKey(const Key('details.copyTracking'));
      expect(tester.getSize(copy).height, greaterThanOrEqualTo(48));
      await tester.tap(copy);
      await tester.pump();
      expect(copied, [legacy]);
      expect(find.text('Tracking number copied'), findsOneWidget);
    });
  });
}
