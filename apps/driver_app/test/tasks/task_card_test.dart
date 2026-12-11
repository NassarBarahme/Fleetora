import 'package:fleetora_core/fleetora_core.dart';
import 'package:fleetora_driver/core/widgets/a11y.dart';
import 'package:fleetora_driver/features/tasks/data/task.dart';
import 'package:fleetora_driver/features/tasks/task_launch.dart';
import 'package:fleetora_driver/features/tasks/tracking_number_text.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/fakes.dart';
import '../support/task_fixtures.dart';
import 'parcel_number_test.dart' show legacy;
import 'task_details_test.dart' show dialed, mapped, openDetails, overrides;
import 'tasks_page_test.dart' show card, signedIn;

/// OD-153: the driver's card reads recipient → address → status and COD →
/// tracking number (tertiary, one line, middle ellipsis for the long form).
/// The launchers of [overrides] without its clock (the list test has one).
final launchOverrides = overrides.sublist(0, 1) + overrides.sublist(2);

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

  testWidgets('anatomy (OD-166): badges and tracking number, name, address, '
      'then under a divider the collection and the quick actions', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1080, 4800);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    backend.on(
      'GET /driver/tasks',
      serveTasks([
        {
          ...taskJson(
            1,
            status: 'OUT_FOR_DELIVERY',
            priority: 'URGENT',
            amount: '480.00',
            recipientName: 'Rana Odeh',
          ),
          'destinationLandmark': 'Near the mosque',
        },
      ]),
    );
    await signedIn(tester, backend);
    double top(Finder f) => tester.getTopLeft(inCard('p-0001', f)).dy;
    final badge = top(find.byType(StatusBadge).first);
    final tracking = top(find.byKey(const Key('taskCard.tracking')));
    final name = top(find.byKey(const Key('taskCard.name')));
    final address = top(find.byKey(const Key('taskCard.address')));
    final divider = top(find.byType(Divider));
    final cod = top(find.byKey(const Key('taskCard.cod')));
    expect(badge, lessThan(name));
    expect(tracking, lessThan(name));
    expect(name, lessThan(address));
    expect(address, lessThan(divider));
    expect(divider, lessThan(cod));
    // Row A: status first, the priority badge beside it, the number at the end.
    final badges = tester
        .widgetList<StatusBadge>(
          find.descendant(
            of: card('p-0001'),
            matching: find.byType(StatusBadge),
          ),
        )
        .toList();
    expect(badges.map((b) => b.status), ['OUT_FOR_DELIVERY', 'URGENT']);
    expect(badges.every((b) => b.icon != null), isTrue);
    expect(
      tester
          .getCenter(
            inCard('p-0001', find.byKey(const Key('taskCard.tracking'))),
          )
          .dx,
      greaterThan(tester.getCenter(find.byType(StatusBadge).first).dx),
    );
    // Row B: 16 semibold, one line.
    final title = tester.widget<Text>(
      inCard('p-0001', find.byKey(const Key('taskCard.name'))),
    );
    expect(title.style?.fontSize, 16);
    expect(title.style?.fontWeight, FontWeight.w600);
    expect(title.maxLines, 1);
    // Row C: the address with the landmark, at most two lines.
    final line = tester.widget<Text>(
      inCard('p-0001', find.byKey(const Key('taskCard.address'))),
    );
    expect(line.maxLines, 2);
    expect(line.data, contains('Near the mosque'));
    // Row D: Call and Open in maps, 48dp.
    for (final key in ['taskCard.call', 'taskCard.navigate']) {
      final size = tester.getSize(inCard('p-0001', find.byKey(Key(key))));
      expect(size.height, greaterThanOrEqualTo(48), reason: key);
      expect(size.width, greaterThanOrEqualTo(48), reason: key);
    }
    // Card radius 12, one token border, no shadow.
    final shape =
        Theme.of(tester.element(card('p-0001'))).cardTheme.shape!
            as RoundedRectangleBorder;
    expect(shape.borderRadius, BorderRadius.circular(12));
  });

  testWidgets('every open status has its badge with icon and text; priority '
      'only for URGENT and HIGH', (tester) async {
    tester.view.physicalSize = const Size(1080, 4800);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    backend.on(
      'GET /driver/tasks',
      serveTasks([
        taskJson(1, status: 'ASSIGNED', priority: 'HIGH'),
        taskJson(2, status: 'OUT_FOR_DELIVERY'),
        taskJson(3, status: 'FAILED_DELIVERY', priority: 'URGENT'),
      ]),
    );
    await signedIn(tester, backend);
    List<String> statuses(String id) => [
      for (final badge in tester.widgetList<StatusBadge>(
        find.descendant(of: card(id), matching: find.byType(StatusBadge)),
      ))
        badge.status,
    ];
    expect(statuses('p-0001'), ['ASSIGNED', 'HIGH']);
    expect(statuses('p-0002'), ['OUT_FOR_DELIVERY']);
    expect(statuses('p-0003'), ['FAILED_DELIVERY', 'URGENT']);
    expect(inCard('p-0001', find.text('Assigned to driver')), findsOneWidget);
    expect(inCard('p-0001', find.text('High')), findsOneWidget);
    expect(inCard('p-0003', find.text('Delivery failed')), findsOneWidget);
    expect(
      inCard('p-0003', find.byIcon(Icons.report_outlined)),
      findsOneWidget,
    );
  });

  testWidgets('COD: a pill from the server string; otherwise "No collection"', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1080, 4800);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    backend.on(
      'GET /driver/tasks',
      serveTasks([taskJson(1, amount: '480.00'), taskJson(2)]),
    );
    await signedIn(tester, backend);
    final cod = inCard('p-0001', find.byKey(const Key('taskCard.cod')));
    expect(find.descendant(of: cod, matching: find.text('COD')), findsOne);
    final amount = tester.widget<Text>(
      find.descendant(of: cod, matching: find.text('480 ₪')),
    );
    expect(amount.textDirection, TextDirection.ltr);
    expect(amount.style?.color, FleetoraColors.navy);
    expect(amount.style?.fontWeight, FontWeight.w600);
    expect(
      inCard('p-0001', find.byKey(const Key('taskCard.noCod'))),
      findsNothing,
    );
    expect(
      inCard('p-0002', find.byKey(const Key('taskCard.cod'))),
      findsNothing,
    );
    expect(inCard('p-0002', find.text('No collection')), findsOneWidget);
  });

  testWidgets('quick actions: hidden without a phone or an address; they use '
      'the existing launchers', (tester) async {
    tester.view.physicalSize = const Size(1080, 4800);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    dialed.clear();
    mapped.clear();
    backend.on(
      'GET /driver/tasks',
      serveTasks([
        taskJson(1),
        {...taskJson(2), 'recipientPhone': null},
        {...taskJson(3), 'recipientPhone': null, 'destination': ' '},
      ]),
    );
    await signedIn(tester, backend, overrides: launchOverrides);
    expect(
      inCard('p-0002', find.byKey(const Key('taskCard.call'))),
      findsNothing,
    );
    expect(
      inCard('p-0002', find.byKey(const Key('taskCard.navigate'))),
      findsOneWidget,
    );
    expect(
      inCard('p-0003', find.byKey(const Key('taskCard.call'))),
      findsNothing,
    );
    expect(
      inCard('p-0003', find.byKey(const Key('taskCard.navigate'))),
      findsNothing,
    );
    await tester.tap(inCard('p-0001', find.byKey(const Key('taskCard.call'))));
    await tester.pumpAndSettle();
    expect(dialed, ['+970599123456']);
    await tester.tap(
      inCard('p-0001', find.byKey(const Key('taskCard.navigate'))),
    );
    await tester.pumpAndSettle();
    expect(mapped.single.scheme, 'geo');
    // The buttons never open the details.
    expect(find.text('Parcel details'), findsNothing);
  });

  testWidgets('a final status shows no quick actions', (tester) async {
    expect(
      isActiveTask(Task.fromJson(taskJson(1, status: 'DELIVERED'))),
      isFalse,
    );
    expect(
      canCallRecipient(Task.fromJson(taskJson(1, status: 'DELIVERED'))),
      isFalse,
    );
    expect(
      canNavigate(Task.fromJson(taskJson(1, status: 'CANCELLED'))),
      isFalse,
    );
    expect(canCallRecipient(Task.fromJson(taskJson(1))), isTrue);
  });

  for (final (code, cod) in [('en', 'COD'), ('ar', 'التحصيل')]) {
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
      // The location strip is one line: its action sits beside the state.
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
