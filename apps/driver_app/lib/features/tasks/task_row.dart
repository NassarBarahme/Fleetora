import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';

import '../../app/localization/copy.dart';
import '../../core/widgets/a11y.dart';
import '../../core/widgets/feedback.dart';
import '../../core/widgets/surfaces.dart';
import 'data/task.dart';
import 'task_launch.dart';
import 'tracking_number_text.dart';

/// One task as a row inside a grouped surface (owner redesign task), never a
/// box of its own: a leading 8dp status dot; the recipient's name 16
/// semibold; the place 14 secondary; a 12 muted meta line with the status
/// in words (and URGENT or HIGH), plus the shortened tracking number when
/// [detailed]; the amount to collect and a chevron at the end. At least
/// 64dp. The whole row is one TalkBack stop that opens the details.
///
/// [detailed] (Tasks and search) shows the address line instead of
/// "locality · area" and the tracking number in the meta line.
class TaskRow extends StatelessWidget {
  const TaskRow({
    super.key,
    required this.task,
    required this.onOpen,
    this.detailed = false,
  });
  final Task task;
  final VoidCallback onOpen;
  final bool detailed;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final muted = text.bodySmall?.copyWith(
      color: FleetoraColors.mutedForeground,
      fontFeatures: tabular,
    );
    final status = context.tr(statusKey(task.status));
    final priority = task.priority == 'URGENT' || task.priority == 'HIGH'
        ? context.tr('priority_${task.priority}')
        : null;
    final place = detailed ? taskAddressLine(task) : taskPlaceLine(task);
    final tracking = task.trackingNumber;
    final cod = task.hasAmountToCollect;
    // Large text: the amount takes its own line in the column, never broken
    // and never squeezing the name.
    final codInline = cod && MediaQuery.textScalerOf(context).scale(10) > 13;
    final money = MoneyText(
      task.amountToCollect,
      task.currency,
      key: const Key('taskRow.cod'),
      style: text.labelLarge?.copyWith(
        color: FleetoraColors.navy,
        fontFeatures: tabular,
      ),
    );
    final spoken = [
      task.recipientName ?? '—',
      place,
      context.tr('a11y_status').replaceAll('VALUE', status),
      if (priority != null)
        context.tr('a11y_priority').replaceAll('VALUE', priority),
      if (task.scheduledAt != null)
        '${context.tr('tasks_scheduled')}: '
            '${formatIsoDateTime(task.scheduledAt, context.localeName)}',
      if (detailed && tracking != null)
        trackingNumberSemantics(context, tracking),
      if (cod)
        '${context.tr('tasks_cod')} '
            '${moneySemantics(context, task.amountToCollect, task.currency)}',
    ].join('. ');
    return Semantics(
      key: ValueKey('task.${task.parcelId}'),
      button: true,
      label: spoken,
      onTap: onOpen,
      excludeSemantics: true,
      child: InkWell(
        onTap: onOpen,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 64),
          child: Padding(
            padding: const EdgeInsetsDirectional.fromSTEB(16, 12, 8, 12),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Padding(
                  // Centered on the name's first line.
                  padding: EdgeInsets.only(
                    top: MediaQuery.textScalerOf(context).scale(16) * 0.7 - 4,
                  ),
                  child: StatusDot(status: task.status),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        task.recipientName ?? '—',
                        key: const Key('taskRow.name'),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: text.titleSmall?.copyWith(
                          color: FleetoraColors.navy,
                        ),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        place,
                        key: const Key('taskRow.place'),
                        maxLines: detailed ? 2 : 1,
                        overflow: TextOverflow.ellipsis,
                        style: text.bodyMedium?.copyWith(
                          color: FleetoraColors.mutedForeground,
                        ),
                      ),
                      const SizedBox(height: 4),
                      Wrap(
                        spacing: 8,
                        runSpacing: 2,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: [
                          Text(
                            status,
                            key: const Key('taskRow.status'),
                            style: text.labelMedium?.copyWith(
                              color: FleetoraColors.toneColors(
                                statusTone(task.status),
                              ).foreground,
                            ),
                          ),
                          if (priority != null)
                            Text(
                              priority,
                              key: const Key('taskRow.priority'),
                              style: text.labelMedium?.copyWith(
                                color: FleetoraColors.toneColors(
                                  statusTone(task.priority),
                                ).foreground,
                              ),
                            ),
                          if (task.scheduledAt != null)
                            Text(
                              '${context.tr('tasks_scheduled')}: '
                              '${formatIsoDateTime(task.scheduledAt, context.localeName)}',
                              key: const Key('taskRow.scheduled'),
                              style: muted,
                            ),
                          if (detailed && tracking != null)
                            Text(
                              shortTrackingNumber(tracking),
                              key: const Key('taskRow.tracking'),
                              maxLines: 1,
                              softWrap: false,
                              textDirection: TextDirection.ltr,
                              style: muted,
                            ),
                        ],
                      ),
                      if (codInline) ...[
                        const SizedBox(height: 4),
                        Wrap(
                          spacing: 6,
                          children: [
                            Text(
                              context.tr('tasks_cod'),
                              style: text.labelLarge?.copyWith(
                                color: FleetoraColors.navy,
                              ),
                            ),
                            money,
                          ],
                        ),
                      ],
                    ],
                  ),
                ),
                const SizedBox(width: 8),
                if (cod && !codInline)
                  Padding(padding: const EdgeInsets.only(top: 2), child: money),
                const ExcludeSemantics(
                  // Mirrors itself in RTL: points to the end.
                  child: Icon(
                    Icons.chevron_right_outlined,
                    size: 20,
                    color: FleetoraColors.mutedForeground,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Copy key for any shipment status the server may return; unknown
/// statuses read "other".
String statusKey(String status) =>
    const {
      'ASSIGNED',
      'OUT_FOR_DELIVERY',
      'FAILED_DELIVERY',
      'DELIVERED',
      'CANCELLED',
    }.contains(status)
    ? 'status_$status'
    : 'status_other';
