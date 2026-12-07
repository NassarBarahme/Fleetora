import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/painting.dart';
import 'package:flutter_test/flutter_test.dart';

/// WCAG AA from DESIGN_SYSTEM.md: text 4.5:1, focus indicators 3:1.
void main() {
  test('contrastRatio matches the WCAG formula', () {
    expect(
      contrastRatio(const Color(0xff000000), const Color(0xffffffff)),
      closeTo(21, 0.01),
    );
    expect(
      contrastRatio(const Color(0xffffffff), const Color(0xffffffff)),
      closeTo(1, 0.001),
    );
    expect(
      contrastRatio(const Color(0xff777777), const Color(0xffffffff)),
      closeTo(4.48, 0.01),
    );
  });

  final text = <String, (Color, Color)>{
    'navy on amber (primary action)': (
      FleetoraColors.navy,
      FleetoraColors.amber,
    ),
    'navy on amber pressed': (FleetoraColors.navy, FleetoraColors.amberPressed),
    'navy on background (secondary button)': (
      FleetoraColors.navy,
      FleetoraColors.background,
    ),
    'navy on surface': (FleetoraColors.navy, FleetoraColors.surface),
    'muted text on surface': (
      FleetoraColors.mutedForeground,
      FleetoraColors.surface,
    ),
    'muted text on background': (
      FleetoraColors.mutedForeground,
      FleetoraColors.background,
    ),
    'white on navy (app bar)': (FleetoraColors.surface, FleetoraColors.navy),
    'muted navy text on navy': (FleetoraColors.navyMuted, FleetoraColors.navy),
    'white on danger (danger button)': (
      FleetoraColors.surface,
      FleetoraColors.danger,
    ),
    for (final tone in StatusTone.values)
      '${tone.name} badge text on its background': (
        FleetoraColors.toneColors(tone).foreground,
        FleetoraColors.toneColors(tone).background,
      ),
  };
  text.forEach((name, pair) {
    test('text contrast ≥ 4.5:1 — $name', () {
      expect(contrastRatio(pair.$1, pair.$2), greaterThanOrEqualTo(4.5));
    });
  });

  for (final (name, surface) in [
    ('surface', FleetoraColors.surface),
    ('background', FleetoraColors.background),
    ('navy', FleetoraColors.navy),
  ]) {
    test('focus ring contrast ≥ 3:1 on $name', () {
      expect(
        contrastRatio(FleetoraColors.focusRing, surface),
        greaterThanOrEqualTo(3),
      );
    });
  }
}
