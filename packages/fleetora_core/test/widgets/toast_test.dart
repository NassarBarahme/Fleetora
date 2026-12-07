import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/widget_harness.dart';

Future<BuildContext> host(
  WidgetTester tester, {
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
    width: 320,
  );
  return context;
}

void main() {
  testWidgets(
    'success is polite, tinted with the success tone and dismissible',
    (tester) async {
      final context = await host(tester);
      showToast(
        context,
        message: 'Delivery confirmed.',
        dismissLabel: 'Dismiss',
        tone: StatusTone.success,
      );
      await tester.pumpAndSettle();
      final bar = tester.widget<SnackBar>(find.byType(SnackBar));
      expect(bar.backgroundColor, FleetoraColors.success.background);
      expect(find.byTooltip('Dismiss'), findsOneWidget);
      expect(find.text('Delivery confirmed.'), findsOneWidget);
      await tester.pump(const Duration(seconds: 6));
      await tester.pumpAndSettle();
      expect(find.text('Delivery confirmed.'), findsNothing);
    },
  );

  testWidgets('a failure stays until the user dismisses it', (tester) async {
    final context = await host(tester);
    showToast(
      context,
      message: 'Could not save.',
      dismissLabel: 'Dismiss',
      tone: StatusTone.danger,
    );
    await tester.pumpAndSettle();
    await tester.pump(const Duration(minutes: 5));
    expect(find.text('Could not save.'), findsOneWidget);
    await tester.tap(find.byTooltip('Dismiss'));
    await tester.pumpAndSettle();
    expect(find.text('Could not save.'), findsNothing);
  });

  testWidgets('no overflow at 200% text in RTL', (tester) async {
    final context = await host(
      tester,
      direction: TextDirection.rtl,
      textScale: 2,
    );
    showToast(
      context,
      message: 'تعذّر الحفظ. أعد تحميل الطرد قبل المحاولة مجددًا.',
      dismissLabel: 'إغلاق',
      tone: StatusTone.danger,
    );
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
  });
}
