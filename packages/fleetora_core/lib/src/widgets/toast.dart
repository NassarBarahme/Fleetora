import 'package:flutter/material.dart';

import '../status/status.dart';
import '../theme/fleetora_colors.dart';

/// OD-129 Toast: mutation feedback only. Success and info dismiss themselves;
/// warnings and failures stay until dismissed. Never the only place for a
/// required form error.
void showToast(
  BuildContext context, {
  required String message,
  required String dismissLabel,
  StatusTone tone = StatusTone.info,
}) {
  final colors = FleetoraColors.toneColors(tone);
  final stays = tone == StatusTone.danger || tone == StatusTone.warning;
  final messenger = ScaffoldMessenger.of(context);
  messenger
    ..hideCurrentSnackBar()
    ..showSnackBar(
      SnackBar(
        behavior: SnackBarBehavior.floating,
        backgroundColor: colors.background,
        elevation: 0,
        persist: stays,
        duration: stays ? const Duration(days: 1) : const Duration(seconds: 4),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(8),
          side: BorderSide(color: colors.border),
        ),
        padding: const EdgeInsetsDirectional.only(start: 16, end: 4),
        content: Row(
          children: [
            Expanded(
              child: Text(
                message,
                style: Theme.of(context).textTheme.bodyMedium
                    ?.copyWith(color: colors.foreground),
              ),
            ),
            IconButton(
              tooltip: dismissLabel,
              color: colors.foreground,
              icon: const Icon(Icons.close_outlined),
              onPressed: messenger.hideCurrentSnackBar,
            ),
          ],
        ),
      ),
    );
}
