import 'package:flutter/material.dart';

import '../theme/fleetora_colors.dart';
import 'fleetora_button.dart';

/// OD-129 ConfirmDialog. [title] and [confirmLabel] are verb + object;
/// [consequence] states what happens. Cancel comes first and has focus.
///
/// With [onConfirm], the dialog runs the write itself: both buttons are
/// disabled and the dialog cannot be dismissed while it is pending; on failure
/// it stays open with [errorText] and never retries by itself.
/// Returns true only when confirmed (and [onConfirm] completed).
Future<bool> showConfirmDialog(
  BuildContext context, {
  required String title,
  required String consequence,
  required String confirmLabel,
  required String cancelLabel,
  bool destructive = false,
  Future<void> Function()? onConfirm,
  String Function(Object error)? errorText,
}) async {
  assert(onConfirm == null || errorText != null, 'errorText is required');
  final result = await showDialog<bool>(
    context: context,
    builder: (_) => _ConfirmDialog(
      title: title,
      consequence: consequence,
      confirmLabel: confirmLabel,
      cancelLabel: cancelLabel,
      destructive: destructive,
      onConfirm: onConfirm,
      errorText: errorText,
    ),
  );
  return result ?? false;
}

class _ConfirmDialog extends StatefulWidget {
  const _ConfirmDialog({
    required this.title,
    required this.consequence,
    required this.confirmLabel,
    required this.cancelLabel,
    required this.destructive,
    required this.onConfirm,
    required this.errorText,
  });
  final String title;
  final String consequence;
  final String confirmLabel;
  final String cancelLabel;
  final bool destructive;
  final Future<void> Function()? onConfirm;
  final String Function(Object error)? errorText;

  @override
  State<_ConfirmDialog> createState() => _ConfirmDialogState();
}

class _ConfirmDialogState extends State<_ConfirmDialog> {
  bool _pending = false;
  String? _error;

  Future<void> _confirm() async {
    // A second tap in the same frame still reaches this handler before the
    // pending button is rebuilt: only the first one runs the write.
    if (_pending) return;
    final onConfirm = widget.onConfirm;
    if (onConfirm == null) {
      Navigator.of(context).pop(true);
      return;
    }
    setState(() {
      _pending = true;
      _error = null;
    });
    try {
      await onConfirm();
      if (mounted) Navigator.of(context).pop(true);
    } on Object catch (error) {
      if (!mounted) return;
      setState(() {
        _pending = false;
        _error = widget.errorText?.call(error);
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final error = _error;
    return PopScope(
      canPop: !_pending,
      child: AlertDialog(
        title: Text(widget.title, style: text.titleMedium),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(widget.consequence, style: text.bodyMedium),
              if (error != null) ...[
                const SizedBox(height: 12),
                Semantics(
                  liveRegion: true,
                  child: Text(
                    error,
                    style: text.bodyMedium?.copyWith(
                      color: FleetoraColors.danger,
                    ),
                  ),
                ),
              ],
            ],
          ),
        ),
        actions: [
          FleetoraButton(
            label: widget.cancelLabel,
            autofocus: true,
            onPressed: _pending ? null : () => Navigator.of(context).pop(false),
          ),
          FleetoraButton(
            label: widget.confirmLabel,
            variant: widget.destructive
                ? FleetoraButtonVariant.danger
                : FleetoraButtonVariant.primary,
            pending: _pending,
            onPressed: _pending ? null : _confirm,
          ),
        ],
      ),
    );
  }
}
