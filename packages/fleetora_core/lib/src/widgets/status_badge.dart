import 'package:flutter/material.dart';

import '../status/status.dart';
import '../theme/fleetora_colors.dart';

/// OD-128: text plus dot, medium weight, tone from `status-map.ts`
/// ([statusTone]); unknown statuses are neutral. The caller supplies the
/// localized [label]. Tone never implies a permission or transition.
///
/// With [icon] (0.7.0) a leading outlined icon in the tone color replaces the
/// dot, so the state reads as icon plus text. The badge stays on one line.
class StatusBadge extends StatelessWidget {
  const StatusBadge({
    super.key,
    required this.status,
    required this.label,
    this.icon,
  });
  final String status;
  final String label;
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    final colors = FleetoraColors.toneColors(statusTone(status));
    return DecoratedBox(
      key: const Key('statusBadge.box'),
      decoration: BoxDecoration(
        color: colors.background,
        border: Border.all(color: colors.border),
        borderRadius: BorderRadius.circular(999),
      ),
      child: Padding(
        padding: const EdgeInsetsDirectional.fromSTEB(10, 4, 10, 4),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            ExcludeSemantics(
              child: icon == null
                  ? Container(
                      key: const Key('statusBadge.dot'),
                      width: 6,
                      height: 6,
                      decoration: BoxDecoration(
                        color: colors.foreground,
                        shape: BoxShape.circle,
                      ),
                    )
                  : Icon(icon, size: 14, color: colors.foreground),
            ),
            SizedBox(width: icon == null ? 6 : 4),
            Flexible(
              child: Text(
                label,
                maxLines: 1,
                softWrap: false,
                overflow: TextOverflow.ellipsis,
                style: Theme.of(context).textTheme.labelMedium?.copyWith(
                  color: colors.foreground,
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
