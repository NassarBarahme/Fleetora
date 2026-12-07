import 'package:flutter/material.dart';

/// OD-126: bundled Inter (English) and Noto Sans Arabic (Arabic), sizes from
/// the DESIGN_SYSTEM.md scale 12/14/16/18/20/24 (no 30 in the apps), weights
/// 400/500/600/700, body line height ≥ 1.4 and Arabic paragraphs 1.75.
abstract final class FleetoraTypography {
  static const interFamily = 'packages/fleetora_core/Inter';
  static const arabicFamily = 'packages/fleetora_core/NotoSansArabic';

  static const latinLineHeight = 1.4;
  static const arabicLineHeight = 1.5;
  static const arabicParagraphLineHeight = 1.75;

  static TextTheme textTheme({required bool arabic}) {
    final family = arabic ? arabicFamily : interFamily;
    final fallback = [arabic ? interFamily : arabicFamily];
    TextStyle style(double size, FontWeight weight, {bool paragraph = false}) =>
        TextStyle(
          fontFamily: family,
          fontFamilyFallback: fallback,
          fontSize: size,
          fontWeight: weight,
          // Never force letter-spacing (DESIGN_SYSTEM.md, Arabic typography).
          letterSpacing: 0,
          height: arabic
              ? (paragraph ? arabicParagraphLineHeight : arabicLineHeight)
              : latinLineHeight,
        );
    return TextTheme(
      displayLarge: style(24, FontWeight.w700),
      displayMedium: style(24, FontWeight.w700),
      displaySmall: style(24, FontWeight.w600),
      headlineLarge: style(24, FontWeight.w700),
      headlineMedium: style(24, FontWeight.w600),
      headlineSmall: style(24, FontWeight.w600),
      titleLarge: style(20, FontWeight.w600),
      titleMedium: style(18, FontWeight.w600),
      titleSmall: style(16, FontWeight.w600),
      bodyLarge: style(16, FontWeight.w400, paragraph: true),
      bodyMedium: style(14, FontWeight.w400, paragraph: true),
      bodySmall: style(12, FontWeight.w400, paragraph: true),
      labelLarge: style(14, FontWeight.w500),
      labelMedium: style(12, FontWeight.w500),
      labelSmall: style(12, FontWeight.w500),
    );
  }
}

/// DESIGN_SYSTEM.md `--motion-default`: 180ms, none under reduced motion.
abstract final class FleetoraMotion {
  static const standard = Duration(milliseconds: 180);
  static const curve = Curves.easeInOut;

  static Duration of(BuildContext context) =>
      MediaQuery.maybeDisableAnimationsOf(context) ?? false
      ? Duration.zero
      : standard;
}
