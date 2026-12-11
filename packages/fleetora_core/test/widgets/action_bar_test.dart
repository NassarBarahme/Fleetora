import 'dart:async';

import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/widget_harness.dart';

const reasonAr = 'التحصيل غير متاح في هذه النسخة، تواصل مع العمليات';
const reasonEn =
    "Collection isn't available in this version — contact operations";

ConfirmationSpec confirmation(String verb) => ConfirmationSpec(
  title: '$verb?',
  consequence: 'The parcel moves on and the company sees it.',
  confirmLabel: verb,
  cancelLabel: 'Cancel',
  errorText: (_) => 'Result unknown. Reload the parcel before trying again.',
);

ButtonStyleButton buttonOf(WidgetTester tester, String label) =>
    tester.widget<ButtonStyleButton>(
      find.ancestor(
        of: find.text(label),
        matching: find.bySubtype<ButtonStyleButton>(),
      ),
    );

Future<void> pumpBar(
  WidgetTester tester,
  ActionBar bar, {
  TextDirection direction = TextDirection.ltr,
  double textScale = 1,
}) => pumpInApp(
  tester,
  bar,
  direction: direction,
  textScale: textScale,
  width: 360,
);

void main() {
  group('OD-132 disabled primary with a reason', () {
    for (final (language, reason, primary, secondary) in [
      ('EN', reasonEn, 'Confirm delivery', 'Record failed delivery'),
      ('AR', reasonAr, 'تأكيد التسليم', 'تسجيل تعذر التسليم'),
    ]) {
      for (final (name, direction, scale) in layoutVariants) {
        testWidgets(
          '$language $name: primary stays primary but disabled, the reason '
          'sits under it, the secondary still works',
          (tester) async {
            var secondaryRuns = 0;
            await pumpBar(
              tester,
              ActionBar(
                primary: ActionSpec(
                  label: primary,
                  disabledReason: reason,
                  onPressed: () async => fail('a disabled action must not run'),
                ),
                secondary: ActionSpec(
                  label: secondary,
                  onPressed: () async => secondaryRuns++,
                ),
              ),
              direction: direction,
              textScale: scale,
            );
            expect(tester.takeException(), isNull);
            final button = tester.widget<FleetoraButton>(
              find.ancestor(
                of: find.text(primary),
                matching: find.byType(FleetoraButton),
              ),
            );
            expect(button.variant, FleetoraButtonVariant.primary);
            expect(buttonOf(tester, primary).onPressed, isNull);
            final reasonBox = tester.getRect(find.text(reason));
            expect(
              reasonBox.top,
              greaterThanOrEqualTo(tester.getRect(find.text(primary)).bottom),
            );
            expect(
              reasonBox.top,
              lessThan(tester.getRect(find.text(secondary)).top),
              reason: 'the reason belongs to the primary, above the secondary',
            );
            await tester.tap(find.text(primary), warnIfMissed: false);
            await tester.pump();
            expect(find.byType(Dialog), findsNothing);
            await tester.tap(find.text(secondary));
            await tester.pumpAndSettle();
            expect(secondaryRuns, 1);
          },
        );
      }
    }

    testWidgets('the reason is announced with the disabled button', (
      tester,
    ) async {
      final semantics = tester.ensureSemantics();
      await pumpBar(
        tester,
        ActionBar(
          primary: ActionSpec(
            label: 'Confirm delivery',
            disabledReason: reasonEn,
            onPressed: () async {},
          ),
        ),
      );
      expect(
        tester.getSemantics(find.byKey(const Key('actionBar.primary'))),
        isSemantics(
          hint: reasonEn,
          isButton: true,
          isEnabled: false,
          hasEnabledState: true,
        ),
      );
      semantics.dispose();
    });

    testWidgets(
      'without a reason the primary is enabled and shows no reason row',
      (tester) async {
        var runs = 0;
        await pumpBar(
          tester,
          ActionBar(
            primary: ActionSpec(
              label: 'Confirm delivery',
              onPressed: () async => runs++,
            ),
          ),
        );
        expect(buttonOf(tester, 'Confirm delivery').onPressed, isNotNull);
        expect(find.byKey(const Key('actionBar.reason')), findsNothing);
        await tester.tap(find.text('Confirm delivery'));
        await tester.pumpAndSettle();
        expect(runs, 1);
      },
    );
  });

  group('OD-133 confirmation', () {
    testWidgets('cancel does not run the action', (tester) async {
      var runs = 0;
      await pumpBar(
        tester,
        ActionBar(
          primary: ActionSpec(
            label: 'Start delivery',
            confirmation: confirmation('Start delivery'),
            onPressed: () async => runs++,
          ),
        ),
      );
      await tester.tap(find.text('Start delivery'));
      await tester.pumpAndSettle();
      expect(find.text('Start delivery?'), findsOneWidget);
      expect(find.textContaining('moves on'), findsOneWidget);
      await tester.tap(find.text('Cancel'));
      await tester.pumpAndSettle();
      expect(runs, 0);
      expect(find.byType(Dialog), findsNothing);
    });

    testWidgets('confirm runs the action once, inside the dialog', (
      tester,
    ) async {
      final pending = Completer<void>();
      var runs = 0;
      await pumpBar(
        tester,
        ActionBar(
          primary: ActionSpec(
            label: 'Confirm delivery',
            confirmation: confirmation('Confirm delivery'),
            onPressed: () {
              runs++;
              return pending.future;
            },
          ),
          secondary: ActionSpec(
            label: 'Record failed delivery',
            onPressed: () async {},
          ),
        ),
      );
      await tester.tap(find.text('Confirm delivery'));
      await tester.pumpAndSettle();
      await tester.tap(
        find.descendant(
          of: find.byType(Dialog),
          matching: find.text('Confirm delivery'),
        ),
      );
      await tester.pump();
      expect(runs, 1);
      expect(find.byType(Dialog), findsOneWidget);
      pending.complete();
      await tester.pumpAndSettle();
      expect(find.byType(Dialog), findsNothing);
      expect(runs, 1);
    });

    testWidgets('a disabled action never opens its confirmation', (
      tester,
    ) async {
      await pumpBar(
        tester,
        ActionBar(
          primary: ActionSpec(
            label: 'Confirm delivery',
            disabledReason: reasonEn,
            confirmation: confirmation('Confirm delivery'),
            onPressed: () async {},
          ),
        ),
      );
      await tester.tap(find.text('Confirm delivery'), warnIfMissed: false);
      await tester.pumpAndSettle();
      expect(find.byType(Dialog), findsNothing);
    });

    testWidgets('confirmation in RTL at 200% text has no overflow', (
      tester,
    ) async {
      await pumpBar(
        tester,
        ActionBar(
          primary: ActionSpec(
            label: 'بدء التوصيل',
            confirmation: const ConfirmationSpec(
              title: 'بدء التوصيل؟',
              consequence: 'ينتقل الطرد إلى قيد التوصيل ويصبح في عهدتك.',
              confirmLabel: 'بدء التوصيل',
              cancelLabel: 'إلغاء',
              errorText: _unknown,
            ),
            onPressed: () async {},
          ),
        ),
        direction: TextDirection.rtl,
        textScale: 2,
      );
      await tester.tap(find.text('بدء التوصيل'));
      await tester.pumpAndSettle();
      expect(find.text('بدء التوصيل؟'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  });

  testWidgets('an action without confirmation shows progress and blocks both '
      'buttons until it finishes', (tester) async {
    final pending = Completer<void>();
    await pumpBar(
      tester,
      ActionBar(
        primary: ActionSpec(
          label: 'Start delivery',
          onPressed: () => pending.future,
        ),
        secondary: ActionSpec(
          label: 'Record failed delivery',
          onPressed: () async {},
        ),
      ),
    );
    await tester.tap(find.text('Start delivery'));
    await tester.pump();
    expect(find.byType(CircularProgressIndicator), findsOneWidget);
    expect(buttonOf(tester, 'Start delivery').onPressed, isNull);
    expect(buttonOf(tester, 'Record failed delivery').onPressed, isNull);
    pending.complete();
    await tester.pumpAndSettle();
    expect(buttonOf(tester, 'Record failed delivery').onPressed, isNotNull);
  });

  testWidgets('0.7.0: an action can choose its variant (a text secondary)', (
    tester,
  ) async {
    await pumpBar(
      tester,
      ActionBar(
        primary: ActionSpec(label: 'Confirm delivery', onPressed: () async {}),
        secondary: ActionSpec(
          label: 'Record failed delivery',
          variant: FleetoraButtonVariant.ghost,
          onPressed: () async {},
        ),
      ),
    );
    expect(
      tester
          .widget<FleetoraButton>(
            find.widgetWithText(FleetoraButton, 'Record failed delivery'),
          )
          .variant,
      FleetoraButtonVariant.ghost,
    );
    expect(
      tester
          .widget<FleetoraButton>(
            find.widgetWithText(FleetoraButton, 'Confirm delivery'),
          )
          .variant,
      FleetoraButtonVariant.primary,
    );
  });
}

String _unknown(Object _) =>
    'النتيجة غير مؤكدة. أعد تحميل الطرد قبل المحاولة مجددًا.';
