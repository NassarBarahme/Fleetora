import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test(
    'OD-22 tokens: navy structure, amber primary with navy ink, no teal',
    () {
      final theme = FleetoraTheme.light();
      final scheme = theme.colorScheme;
      expect(FleetoraColors.navy, const Color(0xff0b1f33));
      expect(FleetoraColors.amber, const Color(0xfff5a524));
      expect(scheme.primary, FleetoraColors.amber);
      expect(scheme.onPrimary, FleetoraColors.navy);
      expect(scheme.secondary, FleetoraColors.navy);
      expect(scheme.error, const Color(0xffb42332));
      expect(theme.scaffoldBackgroundColor, const Color(0xfff5f7fa));
      expect(theme.appBarTheme.backgroundColor, FleetoraColors.navy);
      expect(theme.appBarTheme.foregroundColor, Colors.white);
      expect(theme.textTheme.bodyMedium?.fontFamily, 'NotoSansArabic');
      final palette = [
        scheme.primary,
        scheme.secondary,
        scheme.surface,
        scheme.onSurface,
        theme.scaffoldBackgroundColor,
      ];
      expect(palette, isNot(contains(const Color(0xff0f9f95))));
      expect(palette, isNot(contains(const Color(0xff0b817a))));
    },
  );

  testWidgets('primary action text stays navy on amber in every state', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: FleetoraTheme.light(),
        home: Scaffold(
          body: FilledButton(onPressed: () {}, child: const Text('Go')),
        ),
      ),
    );
    final style = Theme.of(tester.element(find.text('Go')))
        .filledButtonTheme
        .style!;
    for (final states in [
      <WidgetState>{},
      {WidgetState.pressed},
      {WidgetState.hovered},
    ]) {
      expect(style.foregroundColor!.resolve(states), FleetoraColors.navy);
    }
    expect(style.backgroundColor!.resolve({}), FleetoraColors.amber);
    expect(
      style.backgroundColor!.resolve({WidgetState.pressed}),
      const Color(0xffe08e0b),
    );
    expect(
      tester.getSize(find.byType(FilledButton)).height,
      greaterThanOrEqualTo(48),
    );
  });
}
