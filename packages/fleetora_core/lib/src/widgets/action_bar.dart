import 'package:flutter/material.dart';

import '../theme/fleetora_colors.dart';
import 'confirm_dialog.dart';
import 'fleetora_button.dart';

/// What the confirmation dialog of an action says (OD-133). [title] and
/// [confirmLabel] are verb + object; [consequence] states what happens.
class ConfirmationSpec {
  const ConfirmationSpec({
    required this.title,
    required this.consequence,
    required this.confirmLabel,
    required this.cancelLabel,
    required this.errorText,
    this.destructive = false,
  });
  final String title;
  final String consequence;
  final String confirmLabel;
  final String cancelLabel;

  /// Localized text for a failed or uncertain write; never a raw message.
  final String Function(Object error) errorText;
  final bool destructive;
}

/// One action of an [ActionBar]. All copy is supplied by the app.
class ActionSpec {
  const ActionSpec({
    required this.label,
    required this.onPressed,
    this.icon,
    this.disabledReason,
    this.confirmation,
    this.variant,
  });
  final String label;
  final Future<void> Function() onPressed;
  final IconData? icon;

  /// When set, the action is disabled and this one-line reason is shown under
  /// it and announced with it (OD-132). The action keeps its place and variant.
  final String? disabledReason;

  /// When set, pressing asks first and the dialog runs [onPressed] (OD-133).
  final ConfirmationSpec? confirmation;

  /// The button variant (0.7.0); the bar's default when null: primary for
  /// the primary action, secondary for the secondary one.
  final FleetoraButtonVariant? variant;
}

/// Bottom action bar of a record screen (DESIGN_SYSTEM_MOBILE.md §8.2): the
/// screen's single amber primary action, an optional secondary below it, 48dp,
/// above the safe area. While an action runs, both are disabled.
///
/// Which actions exist and whether they are enabled is the caller's decision,
/// taken from the server's rules; this widget only presents it.
class ActionBar extends StatefulWidget {
  const ActionBar({super.key, required this.primary, this.secondary});
  final ActionSpec primary;
  final ActionSpec? secondary;

  @override
  State<ActionBar> createState() => _ActionBarState();
}

class _ActionBarState extends State<ActionBar> {
  ActionSpec? _running;

  Future<void> _run(ActionSpec action) async {
    if (_running != null || action.disabledReason != null) return;
    final confirmation = action.confirmation;
    if (confirmation != null) {
      setState(() => _running = action);
      try {
        await showConfirmDialog(
          context,
          title: confirmation.title,
          consequence: confirmation.consequence,
          confirmLabel: confirmation.confirmLabel,
          cancelLabel: confirmation.cancelLabel,
          destructive: confirmation.destructive,
          onConfirm: action.onPressed,
          errorText: confirmation.errorText,
        );
      } finally {
        if (mounted) setState(() => _running = null);
      }
      return;
    }
    setState(() => _running = action);
    try {
      await action.onPressed();
    } finally {
      if (mounted) setState(() => _running = null);
    }
  }

  Widget _button(ActionSpec action, FleetoraButtonVariant variant, String key) {
    final reason = action.disabledReason;
    final busy = _running != null;
    // One announced element: the button with its disabled reason as hint.
    return MergeSemantics(
      key: Key('actionBar.$key'),
      child: Semantics(
        hint: reason,
        child: FleetoraButton(
          label: action.label,
          icon: action.icon,
          variant: action.variant ?? variant,
          expand: true,
          // The dialog shows its own progress; the bar shows it only for
          // actions that run directly.
          pending: _running == action && action.confirmation == null,
          onPressed: reason != null || busy ? null : () => _run(action),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final reason = widget.primary.disabledReason;
    final secondary = widget.secondary;
    return DecoratedBox(
      decoration: const BoxDecoration(
        color: FleetoraColors.surface,
        border: Border(top: BorderSide(color: FleetoraColors.border)),
      ),
      child: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              _button(widget.primary, FleetoraButtonVariant.primary, 'primary'),
              if (reason != null) ...[
                const SizedBox(height: 8),
                ExcludeSemantics(
                  // Announced as the primary button's hint.
                  child: Row(
                    key: const Key('actionBar.reason'),
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Icon(
                        Icons.info_outlined,
                        size: 18,
                        color: FleetoraColors.mutedForeground,
                      ),
                      const SizedBox(width: 6),
                      Expanded(
                        child: Text(
                          reason,
                          style: Theme.of(context).textTheme.bodyMedium
                              ?.copyWith(color: FleetoraColors.mutedForeground),
                        ),
                      ),
                    ],
                  ),
                ),
              ],
              if (secondary != null) ...[
                const SizedBox(height: 12),
                _button(
                  secondary,
                  FleetoraButtonVariant.secondary,
                  'secondary',
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
