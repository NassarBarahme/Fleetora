import 'package:flutter/material.dart';

import '../widgets/fleetora_button.dart';
import 'fleetora_colors.dart';
import 'fleetora_typography.dart';

/// OD-22 Material theme with the mobile rules of DESIGN_SYSTEM_MOBILE.md
/// (OD-126 typography, OD-127 geometry and focus).
///
/// [languageCode] selects the primary font: Noto Sans Arabic for `ar`, Inter
/// otherwise; the other family is the fallback. Both are bundled here.
abstract final class FleetoraTheme {
  static ThemeData light({String languageCode = 'en'}) {
    const scheme = ColorScheme(
      brightness: Brightness.light,
      primary: FleetoraColors.amber,
      onPrimary: FleetoraColors.navy,
      secondary: FleetoraColors.navy,
      onSecondary: FleetoraColors.surface,
      error: FleetoraColors.danger,
      onError: FleetoraColors.surface,
      surface: FleetoraColors.surface,
      onSurface: FleetoraColors.navy,
      onSurfaceVariant: FleetoraColors.mutedForeground,
      outline: FleetoraColors.mutedForeground,
      outlineVariant: FleetoraColors.border,
      primaryContainer: FleetoraColors.primarySubtle,
      onPrimaryContainer: FleetoraColors.navy,
      secondaryContainer: FleetoraColors.primarySoft,
      onSecondaryContainer: FleetoraColors.navy,
    );
    final text = FleetoraTypography.textTheme(arabic: languageCode == 'ar');
    const focusRing = FleetoraButton.focusRing;
    WidgetStateProperty<BorderSide?> focusSide([BorderSide? rest]) =>
        WidgetStateProperty.resolveWith(
          (states) => states.contains(WidgetState.focused) ? focusRing : rest,
        );
    return ThemeData(
      useMaterial3: true,
      colorScheme: scheme,
      textTheme: text,
      primaryTextTheme: text,
      scaffoldBackgroundColor: FleetoraColors.background,
      focusColor: FleetoraColors.focusRing.withValues(alpha: 0.24),
      materialTapTargetSize: MaterialTapTargetSize.padded,
      appBarTheme: AppBarTheme(
        backgroundColor: FleetoraColors.navy,
        foregroundColor: FleetoraColors.surface,
        centerTitle: false,
        titleTextStyle: text.titleLarge?.copyWith(
          color: FleetoraColors.surface,
        ),
      ),
      navigationBarTheme: NavigationBarThemeData(
        backgroundColor: FleetoraColors.navy,
        // The active navigation indicator is one of amber's two uses; the icon
        // on it is navy (text on amber is always navy).
        indicatorColor: FleetoraColors.amber,
        iconTheme: WidgetStateProperty.resolveWith(
          (states) => IconThemeData(
            color: states.contains(WidgetState.selected)
                ? FleetoraColors.navy
                : FleetoraColors.navyMuted,
          ),
        ),
        labelTextStyle: WidgetStateProperty.resolveWith(
          (states) => text.labelMedium?.copyWith(
            color: states.contains(WidgetState.selected)
                ? FleetoraColors.surface
                : FleetoraColors.navyMuted,
          ),
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: FleetoraColors.surface,
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(8),
          borderSide: const BorderSide(color: FleetoraColors.mutedForeground),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(8),
          borderSide: const BorderSide(color: FleetoraColors.mutedForeground),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(8),
          borderSide: focusRing,
        ),
      ),
      cardTheme: CardThemeData(
        elevation: 0,
        color: FleetoraColors.surface,
        margin: EdgeInsets.zero,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(FleetoraRadius.card),
          side: const BorderSide(color: FleetoraColors.border),
        ),
      ),
      // Material button types map to the web hierarchy: FilledButton is the
      // single amber primary, ElevatedButton the default secondary,
      // OutlinedButton the outline and TextButton the ghost variant.
      filledButtonTheme: FilledButtonThemeData(
        style: FleetoraButton.styleFor(FleetoraButtonVariant.primary),
      ),
      elevatedButtonTheme: ElevatedButtonThemeData(
        style: FleetoraButton.styleFor(FleetoraButtonVariant.secondary),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: FleetoraButton.styleFor(FleetoraButtonVariant.outline),
      ),
      textButtonTheme: TextButtonThemeData(
        style: FleetoraButton.styleFor(FleetoraButtonVariant.ghost),
      ),
      iconButtonTheme: IconButtonThemeData(
        style: ButtonStyle(
          minimumSize: const WidgetStatePropertyAll(Size(48, 48)),
          side: focusSide(),
        ),
      ),
      dialogTheme: DialogThemeData(
        backgroundColor: FleetoraColors.surface,
        barrierColor: FleetoraColors.overlay,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
      ),
    );
  }
}
