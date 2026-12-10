import 'package:flutter/material.dart';

import '../theme/fleetora_colors.dart';

/// Button hierarchy of DESIGN_SYSTEM.md (web `Button`): one amber primary per
/// screen, secondary by default.
/// 0.7.0: `navy` (filled navy, white text) for a strong action that is not the
/// screen's amber primary, and `dangerOutline` (danger text and border on the
/// surface) for a destructive action that is not a confirmation.
enum FleetoraButtonVariant {
  primary,
  secondary,
  outline,
  ghost,
  danger,
  navy,
  dangerOutline,
}

class FleetoraButton extends StatelessWidget {
  const FleetoraButton({
    super.key,
    required this.label,
    required this.onPressed,
    this.variant = FleetoraButtonVariant.secondary,
    this.icon,
    this.pending = false,
    this.expand = false,
    this.autofocus = false,
  });

  final String label;
  final VoidCallback? onPressed;
  final FleetoraButtonVariant variant;

  /// A Material outlined icon (OD-130).
  final IconData? icon;

  /// Disables the button and shows progress while a write is in flight.
  final bool pending;
  final bool expand;
  final bool autofocus;

  /// The style of [variant]: 48dp minimum, radius 8, a 2px #3273B5 focus
  /// ring, and navy text on amber for the primary action (OD-127).
  static ButtonStyle styleFor(FleetoraButtonVariant variant) {
    final (background, foreground, hover, side) = switch (variant) {
      FleetoraButtonVariant.primary => (
        FleetoraColors.amber,
        FleetoraColors.navy,
        FleetoraColors.amberPressed,
        BorderSide.none,
      ),
      FleetoraButtonVariant.secondary => (
        FleetoraColors.background,
        FleetoraColors.navy,
        FleetoraColors.border,
        BorderSide.none,
      ),
      FleetoraButtonVariant.outline => (
        FleetoraColors.surface,
        FleetoraColors.navy,
        FleetoraColors.primarySubtle,
        const BorderSide(color: FleetoraColors.borderStrong),
      ),
      FleetoraButtonVariant.ghost => (
        Colors.transparent,
        FleetoraColors.navy,
        FleetoraColors.primarySubtle,
        BorderSide.none,
      ),
      FleetoraButtonVariant.danger => (
        FleetoraColors.danger,
        FleetoraColors.surface,
        FleetoraColors.dangerHover,
        BorderSide.none,
      ),
      FleetoraButtonVariant.navy => (
        FleetoraColors.navy,
        FleetoraColors.surface,
        FleetoraColors.navyHover,
        BorderSide.none,
      ),
      FleetoraButtonVariant.dangerOutline => (
        FleetoraColors.surface,
        FleetoraColors.danger,
        FleetoraColors.dangerTone.background,
        const BorderSide(color: FleetoraColors.danger),
      ),
    };
    final primary = variant == FleetoraButtonVariant.primary;
    return ButtonStyle(
      minimumSize: const WidgetStatePropertyAll(Size(48, 48)),
      padding: const WidgetStatePropertyAll(
        EdgeInsets.symmetric(horizontal: 16, vertical: 12),
      ),
      shape: WidgetStatePropertyAll(
        RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
      ),
      elevation: const WidgetStatePropertyAll(0),
      shadowColor: const WidgetStatePropertyAll(Colors.transparent),
      backgroundColor: WidgetStateProperty.resolveWith((states) {
        if (states.contains(WidgetState.disabled)) {
          return variant == FleetoraButtonVariant.ghost
              ? Colors.transparent
              : FleetoraColors.border;
        }
        if (states.contains(WidgetState.pressed) ||
            states.contains(WidgetState.hovered)) {
          return hover;
        }
        return background;
      }),
      foregroundColor: WidgetStateProperty.resolveWith(
        (states) => states.contains(WidgetState.disabled) && !primary
            ? FleetoraColors.mutedForeground
            : foreground,
      ),
      overlayColor: WidgetStatePropertyAll(foreground.withValues(alpha: 0.08)),
      side: WidgetStateProperty.resolveWith(
        (states) => states.contains(WidgetState.focused) ? focusRing : side,
      ),
    );
  }

  static const focusRing = BorderSide(
    color: FleetoraColors.focusRing,
    width: 2,
  );

  @override
  Widget build(BuildContext context) {
    final style = styleFor(variant);
    final ink = style.foregroundColor!.resolve({})!;
    final leading = pending
        ? SizedBox.square(
            dimension: 16,
            child: CircularProgressIndicator(strokeWidth: 2, color: ink),
          )
        : icon == null
        ? null
        : Icon(icon, size: 20);
    final button = FilledButton(
      style: style,
      autofocus: autofocus,
      onPressed: pending ? null : onPressed,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (leading != null) ...[leading, const SizedBox(width: 8)],
          Flexible(child: Text(label, textAlign: TextAlign.center)),
        ],
      ),
    );
    return expand ? SizedBox(width: double.infinity, child: button) : button;
  }
}
