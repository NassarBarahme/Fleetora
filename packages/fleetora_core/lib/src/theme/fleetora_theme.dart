import 'package:flutter/material.dart';

import 'fleetora_colors.dart';

/// OD-22 Material theme. The app must declare the [fontFamily] font asset.
abstract final class FleetoraTheme {
  static ThemeData light({String fontFamily = 'NotoSansArabic'}) {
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
    final shape = RoundedRectangleBorder(
      borderRadius: BorderRadius.circular(8),
    );
    return ThemeData(
      useMaterial3: true,
      fontFamily: fontFamily,
      colorScheme: scheme,
      scaffoldBackgroundColor: FleetoraColors.background,
      focusColor: FleetoraColors.focusRing.withValues(alpha: 0.24),
      appBarTheme: const AppBarTheme(
        backgroundColor: FleetoraColors.navy,
        foregroundColor: FleetoraColors.surface,
        centerTitle: false,
      ),
      navigationBarTheme: NavigationBarThemeData(
        backgroundColor: FleetoraColors.navy,
        indicatorColor: FleetoraColors.navyHover,
        iconTheme: WidgetStateProperty.resolveWith(
          (states) => IconThemeData(
            color: states.contains(WidgetState.selected)
                ? FleetoraColors.amber
                : FleetoraColors.navyMuted,
          ),
        ),
        labelTextStyle: WidgetStateProperty.resolveWith(
          (states) => TextStyle(
            fontFamily: fontFamily,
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
          borderSide: const BorderSide(
            color: FleetoraColors.focusRing,
            width: 2,
          ),
        ),
      ),
      cardTheme: CardThemeData(
        elevation: 0,
        color: FleetoraColors.surface,
        margin: EdgeInsets.zero,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(12),
          side: const BorderSide(color: FleetoraColors.border),
        ),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: ButtonStyle(
          minimumSize: const WidgetStatePropertyAll(Size(48, 48)),
          shape: WidgetStatePropertyAll(shape),
          foregroundColor: const WidgetStatePropertyAll(FleetoraColors.navy),
          backgroundColor: WidgetStateProperty.resolveWith((states) {
            if (states.contains(WidgetState.disabled)) {
              return FleetoraColors.border;
            }
            if (states.contains(WidgetState.pressed) ||
                states.contains(WidgetState.hovered)) {
              return FleetoraColors.amberPressed;
            }
            return FleetoraColors.amber;
          }),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          minimumSize: const Size(48, 48),
          foregroundColor: FleetoraColors.navy,
          side: const BorderSide(color: FleetoraColors.mutedForeground),
          shape: shape,
        ),
      ),
      textButtonTheme: TextButtonThemeData(
        style: TextButton.styleFrom(
          minimumSize: const Size(48, 48),
          foregroundColor: FleetoraColors.navyHover,
        ),
      ),
    );
  }
}
