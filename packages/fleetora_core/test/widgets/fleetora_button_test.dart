import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/widget_harness.dart';

void main() {
  test('variants follow the web Button: secondary is the default', () {
    expect(
      const FleetoraButton(onPressed: null, label: 'x').variant,
      FleetoraButtonVariant.secondary,
    );
    final colors = {
      FleetoraButtonVariant.primary: (
        FleetoraColors.amber,
        FleetoraColors.navy,
      ),
      FleetoraButtonVariant.secondary: (
        FleetoraColors.background,
        FleetoraColors.navy,
      ),
      FleetoraButtonVariant.outline: (
        FleetoraColors.surface,
        FleetoraColors.navy,
      ),
      FleetoraButtonVariant.danger: (
        FleetoraColors.danger,
        FleetoraColors.surface,
      ),
    };
    colors.forEach((variant, pair) {
      final style = FleetoraButton.styleFor(variant);
      expect(style.backgroundColor!.resolve({}), pair.$1, reason: variant.name);
      expect(style.foregroundColor!.resolve({}), pair.$2, reason: variant.name);
    });
    expect(
      FleetoraButton.styleFor(FleetoraButtonVariant.secondary).side!
          .resolve({}),
      BorderSide.none,
    );
    expect(
      FleetoraButton.styleFor(FleetoraButtonVariant.outline).side!.resolve({}),
      const BorderSide(color: FleetoraColors.borderStrong),
    );
    for (final variant in FleetoraButtonVariant.values) {
      final style = FleetoraButton.styleFor(variant);
      expect(
        style.side!.resolve({WidgetState.focused}),
        const BorderSide(color: FleetoraColors.focusRing, width: 2),
        reason: variant.name,
      );
      expect(style.minimumSize!.resolve({})!.height, greaterThanOrEqualTo(48));
    }
  });

  for (final (name, direction, scale) in layoutVariants) {
    testWidgets('48dp touch target and no overflow: $name', (tester) async {
      var taps = 0;
      await pumpInApp(
        tester,
        Wrap(
          children: [
            for (final variant in FleetoraButtonVariant.values)
              FleetoraButton(
                variant: variant,
                icon: Icons.refresh_outlined,
                label: 'إعادة المحاولة ${variant.name}',
                onPressed: () => taps++,
              ),
          ],
        ),
        direction: direction,
        textScale: scale,
        width: 320,
      );
      expect(tester.takeException(), isNull);
      for (final button in tester.widgetList(find.byType(FleetoraButton))) {
        final size = tester.getSize(find.byWidget(button));
        expect(size.height, greaterThanOrEqualTo(48));
        expect(size.width, greaterThanOrEqualTo(48));
      }
      await tester.tap(find.textContaining('primary'));
      expect(taps, 1);
    });
  }

  testWidgets('a pending button is disabled and announces progress', (
    tester,
  ) async {
    await pumpInApp(
      tester,
      FleetoraButton(
        variant: FleetoraButtonVariant.primary,
        label: 'Start delivery',
        pending: true,
        onPressed: () {},
      ),
    );
    expect(
      tester.widget<ButtonStyleButton>(find.byType(FilledButton)).onPressed,
      isNull,
    );
    expect(find.byType(CircularProgressIndicator), findsOneWidget);
    expect(find.bySemanticsLabel('Start delivery'), findsOneWidget);
  });
}
