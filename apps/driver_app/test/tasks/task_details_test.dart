import 'package:fleetora_core/fleetora_core.dart';
import 'package:fleetora_driver/core/clock.dart';
import 'package:fleetora_driver/core/maps_launcher.dart';
import 'package:fleetora_driver/core/phone_launcher.dart';
import 'package:fleetora_driver/features/tasks/task_details_page.dart';
import 'package:fleetora_driver/core/widgets/surfaces.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/misc.dart' show Override;
import 'package:flutter_test/flutter_test.dart';

import '../support/fakes.dart';
import '../support/ui.dart';
import '../support/task_fixtures.dart';

final dialed = <String>[];

/// Map intents handed to the device; [mapsAvailable] false = no maps app.
final mapped = <Uri>[];
var mapsAvailable = true;
List<Override> get overrides => [
  mapsLauncherProvider.overrideWithValue((uri) async {
    mapped.add(uri);
    return mapsAvailable;
  }),
  clockProvider.overrideWithValue(() => DateTime.utc(2026, 12, 8, 10)),
  phoneLauncherProvider.overrideWithValue((e164) async {
    dialed.add(e164);
    return true;
  }),
  // The real MapLibre view needs a device; tests see a keyed stand-in.
  pinMapBuilderProvider.overrideWithValue(
    (pin, label) => SizedBox(
      key: Key('map.${pin.latitude},${pin.longitude}'),
      height: 200,
      child: Text(label),
    ),
  ),
];

Future<void> openDetails(
  WidgetTester tester,
  FakeBackend backend,
  Map<String, Object?> detail, {
  Locale locale = const Locale('en'),
}) async {
  backend
    ..on('GET /driver/auth/me', (_) => ok(me()))
    ..on(
      'GET /driver/tasks',
      serveTasks([taskJson(7, status: detail['status']! as String)]),
    )
    ..on('GET /driver/parcels/p-0007', (_) => ok(detail));
  await pumpApp(
    tester,
    backend,
    MemoryTokens(Tokens.fromJson(tokenPair('1'))),
    locale: locale,
    overrides: overrides,
  );
  await openTasksTab(tester);
  // At 200% text the list header (filters, sharing line) can push the card
  // below the fold.
  await tester.scrollUntilVisible(
    find.byKey(const ValueKey('task.p-0007')),
    200,
    scrollable: find.byWidgetPredicate(
      (w) => w is Scrollable && w.axisDirection == AxisDirection.down,
    ),
  );
  await tester.pumpAndSettle();
  await tester.tap(find.byKey(const ValueKey('task.p-0007')));
  await tester.pumpAndSettle();
}

/// Drags the details down until [finder] has been built (lazy list).
Future<void> reveal(WidgetTester tester, Finder finder) async {
  for (var i = 0; i < 30 && finder.evaluate().isEmpty; i++) {
    // The details list (the tracking number in the app bar scrolls too).
    await tester.drag(
      find
          .byWidgetPredicate(
            (w) => w is Scrollable && w.axisDirection == AxisDirection.down,
          )
          .last,
      const Offset(0, -150),
    );
    await tester.pumpAndSettle();
  }
  expect(finder, findsWidgets);
}

void main() {
  late FakeBackend backend;
  setUp(() {
    backend = FakeBackend();
    dialed.clear();
    mapped.clear();
  });

  testWidgets('opens the details from the list and shows every section', (
    tester,
  ) async {
    await openDetails(tester, backend, parcelJson(7));
    expect(backend.paths, contains('GET /driver/parcels/p-0007'));
    expect(find.text('Parcel details'), findsOneWidget);
    for (final text in [
      'Delivery failed',
      'Recipient 7',
      'Nablus, Rafidia Street 7',
      'Nablus',
      'Rafidia',
      'Near the mosque',
    ]) {
      await reveal(tester, find.text(text));
      expect(find.text(text), findsWidgets, reason: text);
    }
    await reveal(tester, find.byKey(const Key('map.32.2227,35.2621')));
    for (final text in [
      '117 ₪',
      'Fictional boutique',
      'Books',
      'Ring twice',
      'After 5 PM',
      '2',
      '1.5',
    ]) {
      await reveal(tester, find.text(text));
      expect(find.text(text), findsWidgets, reason: text);
    }
  });

  testWidgets('phones are national format, LTR, and tap to call with E.164', (
    tester,
  ) async {
    await openDetails(tester, backend, parcelJson(7));
    final primary = tester.widget<Text>(find.text('059 912 3456'));
    expect(primary.textDirection, TextDirection.ltr);
    expect(
      tester.widget<Text>(find.text('052 123 4567')).textDirection,
      TextDirection.ltr,
    );
    await tester.tap(find.byTooltip('Call 059 912 3456'));
    await tester.pump();
    expect(dialed, ['+970599123456']);
    final call = tester.getSize(find.byTooltip('Call 059 912 3456'));
    expect(call.width, greaterThanOrEqualTo(48));
    expect(call.height, greaterThanOrEqualTo(48));
  });

  testWidgets('attempts show outcome, reason label, note and the Hebron time', (
    tester,
  ) async {
    await openDetails(tester, backend, parcelJson(7));
    await reveal(tester, find.text('No answer'));
    expect(find.text('Delivery attempts'), findsOneWidget);
    expect(find.text('Customer unreachable'), findsOneWidget);
    expect(find.text('07/12/2026, 12:00 PM'), findsOneWidget);
    // The outcome as dot and text in the attempt row.
    expect(
      find.ancestor(
        of: find.text('Delivery failed').last,
        matching: find.byType(StatusLine),
      ),
      findsOneWidget,
    );
  });

  testWidgets(
    'without a pin: a note instead of the map; without attempts: a note',
    (tester) async {
      await openDetails(
        tester,
        backend,
        parcelJson(7, latitude: null, longitude: null, attempts: []),
      );
      await reveal(
        tester,
        find.text('The delivery location is not pinned on the map.'),
      );
      expect(find.byKey(const Key('map.32.2227,35.2621')), findsNothing);
      await reveal(tester, find.text('No delivery attempts yet.'));
    },
  );

  testWidgets(
    'a parcel no longer assigned is an Error state with mapped copy',
    (tester) async {
      backend
        ..on('GET /driver/auth/me', (_) => ok(me()))
        ..on('GET /driver/tasks', serveTasks([taskJson(7)]))
        ..on(
          'GET /driver/parcels/p-0007',
          (_) => refuse(404, code: 'PARCEL_NOT_FOUND'),
        );
      await pumpApp(
        tester,
        backend,
        MemoryTokens(Tokens.fromJson(tokenPair('1'))),
        overrides: overrides,
      );
      await openTasksTab(tester);
      await tester.tap(find.byKey(const ValueKey('task.p-0007')));
      await tester.pumpAndSettle();
      expect(find.byType(ErrorState), findsOneWidget);
      expect(find.text('This parcel is not assigned to you.'), findsOneWidget);
      expect(find.textContaining('Server message'), findsNothing);
    },
  );

  testWidgets('OD-166: title, tracking number under it with Copy, a header '
      'block, and one card per section', (tester) async {
    await openDetails(tester, backend, {
      ...parcelJson(7, status: 'OUT_FOR_DELIVERY'),
      'priority': 'URGENT',
    });
    expect(find.text('Parcel details'), findsOneWidget);
    // The header block: the status as dot and text, the priority chip for
    // URGENT or HIGH, the full number with Copy and the name 24 semibold.
    expect(
      find.descendant(
        of: find.byKey(const Key('details.status')),
        matching: find.text('Out for delivery'),
      ),
      findsOneWidget,
    );
    expect(
      tester
          .widgetList<StatusBadge>(find.byType(StatusBadge))
          .map((b) => b.status),
      ['URGENT'],
    );
    expect(find.byKey(const Key('details.tracking')), findsOneWidget);
    expect(find.byKey(const Key('details.copyTracking')), findsOneWidget);
    expect(
      tester
          .widget<Text>(find.byKey(const Key('details.recipientName')))
          .style
          ?.fontSize,
      24,
    );
    expect(find.text('Last updated: 12:00 PM'), findsOneWidget);
    // COD: amount and the cash method.
    await reveal(tester, find.text('Collection method'));
    expect(find.text('Cash'), findsOneWidget);
    // Notes only with instructions or customer notes.
    await reveal(tester, find.text('Notes'));
    expect(find.text('Ring twice'), findsOneWidget);
  });

  testWidgets(
    'nothing to collect and no notes: "No collection", no Notes card',
    (tester) async {
      await openDetails(tester, backend, {
        ...parcelJson(7, status: 'OUT_FOR_DELIVERY'),
        'amountToCollect': '0.00',
        'instructions': null,
        'customerNotes': null,
      });
      await reveal(tester, find.byKey(const Key('details.noCod')));
      await reveal(tester, find.text('Delivery attempts'));
      expect(find.text('Notes'), findsNothing);
      expect(find.text('Collection method'), findsNothing);
    },
  );

  testWidgets('the landmark is highlighted in the Address card', (
    tester,
  ) async {
    await openDetails(
      tester,
      backend,
      parcelJson(7, status: 'OUT_FOR_DELIVERY'),
    );
    await reveal(tester, find.byKey(const Key('details.landmark')));
    expect(
      find.descendant(
        of: find.byKey(const Key('details.landmark')),
        matching: find.text('Near the mosque'),
      ),
      findsOneWidget,
    );
  });

  testWidgets('sticky action bar: one full-width primary, the failed action '
      'as a text action', (tester) async {
    await openDetails(tester, backend, {
      ...parcelJson(7, status: 'OUT_FOR_DELIVERY'),
      'amountToCollect': '0.00',
    });
    final bar = find.byType(ActionBar);
    expect(bar, findsOneWidget);
    final primary = tester.widget<FleetoraButton>(
      find.descendant(
        of: bar,
        matching: find.widgetWithText(FleetoraButton, 'Confirm delivery'),
      ),
    );
    expect(primary.variant, FleetoraButtonVariant.primary);
    expect(primary.expand, isTrue);
    final secondary = tester.widget<FleetoraButton>(
      find.descendant(
        of: bar,
        matching: find.widgetWithText(FleetoraButton, 'Record failed delivery'),
      ),
    );
    expect(secondary.variant, FleetoraButtonVariant.ghost);
    // Docked: it stays put while the details scroll.
    final top = tester.getTopLeft(bar).dy;
    await reveal(tester, find.text('Delivery attempts'));
    expect(tester.getTopLeft(bar).dy, top);
  });

  for (final (code, heading) in [('en', 'Recipient'), ('ar', 'المستلم')]) {
    testWidgets(
      '$code details at 360dp and 200% text: no overflow, phone LTR',
      (tester) async {
        tester.platformDispatcher.textScaleFactorTestValue = 2;
        addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
        tester.view.physicalSize = const Size(1080, 2400);
        tester.view.devicePixelRatio = 3;
        addTearDown(tester.view.reset);
        await openDetails(tester, backend, parcelJson(7), locale: Locale(code));
        expect(tester.takeException(), isNull);
        expect(find.text(heading), findsOneWidget);
        expect(
          tester.widget<Text>(find.text('059 912 3456')).textDirection,
          TextDirection.ltr,
        );
        await reveal(
          tester,
          find.text('07/12/2026, 12:00 ${code == 'ar' ? 'م' : 'PM'}'),
        );
        expect(tester.takeException(), isNull);
      },
    );
  }
}
