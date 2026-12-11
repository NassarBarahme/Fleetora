import 'dart:async';

import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/widget_harness.dart';

Future<bool?> open(
  WidgetTester tester, {
  Future<void> Function()? onConfirm,
  bool destructive = true,
  TextDirection direction = TextDirection.ltr,
  double textScale = 1,
}) async {
  late BuildContext context;
  await pumpInApp(
    tester,
    Builder(
      builder: (c) {
        context = c;
        return const SizedBox();
      },
    ),
    direction: direction,
    textScale: textScale,
    width: textScale > 1 ? 320 : 900,
  );
  bool? result;
  unawaited(
    showConfirmDialog(
      context,
      title: 'Record failed delivery?',
      consequence:
          'The parcel moves to Delivery failed and the attempt is saved.',
      confirmLabel: 'Record failed delivery',
      cancelLabel: 'Cancel',
      destructive: destructive,
      onConfirm: onConfirm,
      errorText: (_) =>
          'Result unknown. Reload the parcel before trying again.',
    ).then((value) => result = value),
  );
  await tester.pumpAndSettle();
  return Future.value(result);
}

void main() {
  testWidgets('0.9.0 consequenceSemanticsLabel: read instead of the shown '
      'consequence, which stays visible', (tester) async {
    final handle = tester.ensureSemantics();
    late BuildContext context;
    await pumpInApp(
      tester,
      Builder(
        builder: (c) {
          context = c;
          return const SizedBox();
        },
      ),
    );
    unawaited(
      showConfirmDialog(
        context,
        title: 'Confirm delivery',
        consequence: 'Collect 5.250 JOD in cash.',
        consequenceSemanticsLabel: 'Collect 5.250 Jordanian dinars in cash.',
        confirmLabel: 'Confirm delivery',
        cancelLabel: 'Cancel',
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Collect 5.250 JOD in cash.'), findsOneWidget);
    final node = tester.getSemantics(
      find.byKey(const Key('confirmDialog.consequence')),
    );
    expect(node.label, 'Collect 5.250 Jordanian dinars in cash.');
    handle.dispose();
  });

  testWidgets('without consequenceSemanticsLabel the shown text is read', (
    tester,
  ) async {
    final handle = tester.ensureSemantics();
    await open(tester);
    final node = tester.getSemantics(
      find.byKey(const Key('confirmDialog.consequence')),
    );
    expect(
      node.label,
      'The parcel moves to Delivery failed and the attempt is saved.',
    );
    handle.dispose();
  });

  testWidgets('names the action and its consequence; cancel comes first and '
      'has initial focus', (tester) async {
    await open(tester);
    expect(find.text('Record failed delivery?'), findsOneWidget);
    expect(find.textContaining('moves to Delivery failed'), findsOneWidget);
    final cancel = tester.getCenter(find.text('Cancel'));
    final confirm = tester.getCenter(find.text('Record failed delivery'));
    expect(cancel.dx, lessThan(confirm.dx));
    expect(Focus.of(tester.element(find.text('Cancel'))).hasFocus, isTrue);
    final style = tester.widget<FleetoraButton>(
      find.widgetWithText(FleetoraButton, 'Record failed delivery'),
    );
    expect(style.variant, FleetoraButtonVariant.danger);
  });

  testWidgets('cancel first in RTL too (start side)', (tester) async {
    await open(tester, direction: TextDirection.rtl);
    expect(
      tester.getCenter(find.text('Cancel')).dx,
      greaterThan(tester.getCenter(find.text('Record failed delivery')).dx),
    );
  });

  testWidgets(
    'cancel returns false; confirm runs the action and returns true',
    (tester) async {
      var ran = 0;
      late bool? result;
      late BuildContext context;
      await pumpInApp(
        tester,
        Builder(
          builder: (c) {
            context = c;
            return const SizedBox();
          },
        ),
      );
      for (final button in ['Cancel', 'Confirm it']) {
        unawaited(
          showConfirmDialog(
            context,
            title: 'T',
            consequence: 'C',
            confirmLabel: 'Confirm it',
            cancelLabel: 'Cancel',
            onConfirm: () async => ran++,
            errorText: (_) => 'Failed',
          ).then((value) => result = value),
        );
        await tester.pumpAndSettle();
        await tester.tap(find.text(button));
        await tester.pumpAndSettle();
        expect(result, button != 'Cancel');
      }
      expect(ran, 1);
    },
  );

  testWidgets('while the write is pending both buttons are disabled and the '
      'dialog cannot be dismissed', (tester) async {
    final pending = Completer<void>();
    await open(tester, onConfirm: () => pending.future);
    await tester.tap(find.text('Record failed delivery'));
    await tester.pump();
    for (final button in tester.widgetList<ButtonStyleButton>(
      find.descendant(
        of: find.byType(Dialog),
        matching: find.bySubtype<ButtonStyleButton>(),
      ),
    )) {
      expect(button.onPressed, isNull);
    }
    await tester.tapAt(const Offset(5, 5));
    await tester.pump();
    expect(find.byType(Dialog), findsOneWidget);
    pending.complete();
    await tester.pumpAndSettle();
    expect(find.byType(Dialog), findsNothing);
  });

  testWidgets('a failed write keeps the dialog open with the caller\'s message '
      'and never retries by itself', (tester) async {
    var calls = 0;
    await open(
      tester,
      onConfirm: () async {
        calls++;
        throw Exception('socket closed: 10.0.0.1');
      },
    );
    await tester.tap(find.text('Record failed delivery'));
    await tester.pumpAndSettle();
    expect(find.byType(Dialog), findsOneWidget);
    expect(
      find.text('Result unknown. Reload the parcel before trying again.'),
      findsOneWidget,
    );
    expect(find.textContaining('socket'), findsNothing);
    expect(calls, 1);
  });

  testWidgets('a second confirm tap in the same frame or while pending runs '
      'the write once', (tester) async {
    final pending = Completer<void>();
    var calls = 0;
    await open(
      tester,
      onConfirm: () {
        calls++;
        return pending.future;
      },
    );
    final confirm = find.text('Record failed delivery').last;
    // Two taps before any rebuild: the button still has its handler.
    await tester.tap(confirm);
    await tester.tap(confirm, warnIfMissed: false);
    await tester.pump();
    await tester.tap(confirm, warnIfMissed: false);
    await tester.pump();
    expect(calls, 1);
    pending.complete();
    await tester.pumpAndSettle();
    expect(find.byType(Dialog), findsNothing);
    expect(calls, 1);
  });

  testWidgets('no overflow at 200% text in RTL', (tester) async {
    await open(tester, direction: TextDirection.rtl, textScale: 2);
    expect(tester.takeException(), isNull);
  });
}
