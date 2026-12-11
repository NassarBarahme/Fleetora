import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/widget_harness.dart';

void main() {
  final cases = {
    'ASSIGNED': StatusTone.info,
    'OUT_FOR_DELIVERY': StatusTone.info,
    'FAILED_DELIVERY': StatusTone.danger,
    'DELIVERED': StatusTone.success,
    'HIGH': StatusTone.warning,
    'URGENT': StatusTone.danger,
    'NORMAL': StatusTone.neutral,
    'SOMETHING_NEW': StatusTone.neutral,
  };
  cases.forEach((status, tone) {
    testWidgets(
      '$status: text plus dot in the ${tone.name} tone (status-map.ts)',
      (tester) async {
        await pumpInApp(
          tester,
          StatusBadge(status: status, label: 'Label $status'),
        );
        final colors = FleetoraColors.toneColors(tone);
        final text = tester.widget<Text>(find.text('Label $status'));
        expect(text.style?.color, colors.foreground);
        expect(text.style?.fontWeight, FontWeight.w600);
        expect(text.maxLines, 1);
        expect(text.style?.fontSize, 12);
        final dot = tester.widget<Container>(
          find.byKey(const Key('statusBadge.dot')),
        );
        expect((dot.decoration! as BoxDecoration).color, colors.foreground);
        expect((dot.decoration! as BoxDecoration).shape, BoxShape.circle);
        final box = tester.widget<DecoratedBox>(
          find.byKey(const Key('statusBadge.box')),
        );
        final decoration = box.decoration as BoxDecoration;
        expect(decoration.color, colors.background);
        expect(decoration.border, Border.all(color: colors.border));
      },
    );
  });

  for (final (name, direction, scale) in layoutVariants) {
    testWidgets('lays out without overflow: $name', (tester) async {
      await pumpInApp(
        tester,
        const StatusBadge(
          status: 'OUT_FOR_DELIVERY',
          label: 'قيد التوصيل — out for delivery today',
        ),
        direction: direction,
        textScale: scale,
        width: 200,
      );
      expect(tester.takeException(), isNull);
      final dot = tester.getCenter(find.byKey(const Key('statusBadge.dot')));
      final label = tester.getCenter(find.textContaining('قيد التوصيل'));
      // The dot sits at the logical start of the label.
      expect(
        direction == TextDirection.ltr ? dot.dx < label.dx : dot.dx > label.dx,
        isTrue,
      );
    });
  }

  testWidgets('the label is the accessible text; the dot is decorative', (
    tester,
  ) async {
    final semantics = tester.ensureSemantics();
    await pumpInApp(
      tester,
      const StatusBadge(status: 'ASSIGNED', label: 'Assigned to driver'),
    );
    expect(find.bySemanticsLabel('Assigned to driver'), findsOneWidget);
    semantics.dispose();
  });

  testWidgets('with an icon: the icon replaces the dot, in the tone color, '
      'and the badge never wraps', (tester) async {
    await pumpInApp(
      tester,
      const StatusBadge(
        status: 'OUT_FOR_DELIVERY',
        label: 'Out for delivery',
        icon: Icons.local_shipping_outlined,
      ),
      width: 120,
    );
    expect(find.byKey(const Key('statusBadge.dot')), findsNothing);
    final icon = tester.widget<Icon>(find.byIcon(Icons.local_shipping_outlined));
    expect(icon.color, FleetoraColors.info.foreground);
    expect(icon.size, 14);
    // One line: no taller than one line of 12 at its line height.
    expect(
      tester.getSize(find.byKey(const Key('statusBadge.box'))).height,
      lessThan(32),
    );
    expect(tester.takeException(), isNull);
  });
}
