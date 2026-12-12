import 'dart:async';

import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/localization/copy.dart';
import '../../core/session/driver_session.dart';
import '../../core/widgets/a11y.dart';
import '../../core/widgets/feedback.dart';
import '../../core/widgets/surfaces.dart';
import '../app_config/app_config.dart';
import '../tasks/data/task.dart';
import '../tasks/task_actions.dart';
import '../tasks/task_actions_host.dart';
import '../tasks/task_launch.dart';
import '../tasks/task_row.dart' show statusKey;
import '../tasks/tracking_number_text.dart';

/// The single focused task on Home (owner redesign task): white, radius 12,
/// subtle elevation, overlapping the navy header. The status as a filled
/// badge (the one focused task), the shortened tracking number at the end,
/// the recipient's name 20 semibold, the address in at most two lines and
/// the amount to collect; then Call, WhatsApp and Open in maps (each only
/// with its data, never for a final status) and the actions: one full-width
/// primary ("تم التسليم" or "ابدأ التوصيل") and "تعذّر التسليم" where allowed,
/// through exactly the flows of Task details ([TaskActionsHost]). Tapping
/// the body opens the details.
class CurrentTaskCard extends ConsumerStatefulWidget {
  const CurrentTaskCard({
    super.key,
    required this.task,
    required this.next,
    required this.onOpen,
  });
  final Task task;

  /// No task is out for delivery: this is the first assigned one, labeled
  /// "الطرد التالي".
  final bool next;
  final VoidCallback onOpen;

  @override
  ConsumerState<CurrentTaskCard> createState() => _CurrentTaskCardState();
}

class _CurrentTaskCardState extends ConsumerState<CurrentTaskCard>
    with TaskActionsHost {
  @override
  void didUpdateWidget(CurrentTaskCard old) {
    super.didUpdateWidget(old);
    // Another task (or a new revision): the old notice no longer applies.
    if (old.task.parcelId != widget.task.parcelId) {
      actionNotice = null;
      codNotEnabled = false;
    }
  }

  @override
  Widget build(BuildContext context) {
    final task = widget.task;
    final text = Theme.of(context).textTheme;
    final suspended = ref.watch(
      sessionProvider.select((s) => s.asData?.value?.suspended ?? false),
    );
    ref.watch(codDeliveryFlagProvider);
    final plan = actionPlanFor(task, suspended: suspended);
    final blocked = custodyBlocks(task, plan);
    final tracking = task.trackingNumber;
    final phone = task.recipientPhone;
    final status = context.tr(statusKey(task.status));
    final notice = actionNotice;
    final quick = [
      if (phone != null && canCallRecipient(task))
        IconButton(
          key: const Key('home.current.call'),
          tooltip: context.tr('details_callRecipient'),
          color: FleetoraColors.navy,
          icon: const Icon(Icons.call_outlined),
          onPressed: () => unawaited(callRecipient(context, ref, phone)),
        ),
      if (phone != null && canWhatsApp(task))
        IconButton(
          key: const Key('home.current.whatsapp'),
          tooltip: context.tr('details_whatsAppRecipient'),
          color: FleetoraColors.navy,
          icon: const Icon(Icons.chat_outlined),
          onPressed: () => unawaited(openWhatsApp(context, ref, phone)),
        ),
      if (canNavigate(task))
        IconButton(
          key: const Key('home.current.navigate'),
          tooltip: context.tr('details_navigate'),
          color: FleetoraColors.navy,
          icon: const Icon(Icons.directions_outlined),
          onPressed: () => unawaited(openInMaps(context, ref, task)),
        ),
    ];
    final stackTracking = MediaQuery.textScalerOf(context).scale(10) > 13;
    final trackingText = tracking == null
        ? null
        : Text(
            shortTrackingNumber(tracking),
            key: const Key('home.current.tracking'),
            maxLines: 1,
            softWrap: false,
            textDirection: TextDirection.ltr,
            style: text.bodySmall?.copyWith(
              color: FleetoraColors.mutedForeground,
              fontFeatures: tabular,
            ),
          );
    return Material(
      key: const Key('home.current'),
      color: FleetoraColors.surface,
      elevation: 1,
      shadowColor: FleetoraColors.borderStrong,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(FleetoraRadius.card),
        side: const BorderSide(color: FleetoraColors.border),
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Semantics(
            button: true,
            label: [
              if (widget.next) context.tr('home_nextParcel'),
              context.tr('a11y_status').replaceAll('VALUE', status),
              if (task.priority == 'URGENT' || task.priority == 'HIGH')
                context
                    .tr('a11y_priority')
                    .replaceAll(
                      'VALUE',
                      context.tr('priority_${task.priority}'),
                    ),
              task.recipientName ?? '—',
              taskAddressLine(task),
              if (tracking != null) trackingNumberSemantics(context, tracking),
              if (task.hasAmountToCollect)
                '${context.tr('tasks_cod')} '
                    '${moneySemantics(context, task.amountToCollect, task.currency)}',
            ].join('. '),
            onTap: widget.onOpen,
            excludeSemantics: true,
            child: InkWell(
              key: const Key('home.current.open'),
              onTap: widget.onOpen,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(16, 16, 16, 8),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Wrap(
                            spacing: 8,
                            runSpacing: 4,
                            crossAxisAlignment: WrapCrossAlignment.center,
                            children: [
                              NamedBadge(
                                kind: BadgeKind.status,
                                status: task.status,
                                label: status,
                              ),
                              if (task.priority == 'URGENT' ||
                                  task.priority == 'HIGH')
                                NamedBadge(
                                  kind: BadgeKind.priority,
                                  status: task.priority,
                                  label: context.tr(
                                    'priority_${task.priority}',
                                  ),
                                ),
                              if (widget.next)
                                Text(
                                  context.tr('home_nextParcel'),
                                  key: const Key('home.current.next'),
                                  style: text.labelMedium?.copyWith(
                                    color: FleetoraColors.mutedForeground,
                                  ),
                                ),
                            ],
                          ),
                        ),
                        if (trackingText != null && !stackTracking) ...[
                          const SizedBox(width: 8),
                          trackingText,
                        ],
                      ],
                    ),
                    // Large text: the number under the badges, never
                    // shortening a badge.
                    if (trackingText != null && stackTracking) ...[
                      const SizedBox(height: 4),
                      Align(
                        alignment: AlignmentDirectional.centerStart,
                        child: trackingText,
                      ),
                    ],
                    const SizedBox(height: 12),
                    Text(
                      task.recipientName ?? '—',
                      key: const Key('home.current.name'),
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: text.titleLarge?.copyWith(
                        color: FleetoraColors.navy,
                      ),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      taskAddressLine(task),
                      key: const Key('home.current.address'),
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: text.bodyMedium?.copyWith(
                        color: FleetoraColors.mutedForeground,
                      ),
                    ),
                    if (task.hasAmountToCollect) ...[
                      const SizedBox(height: 8),
                      Wrap(
                        key: const Key('home.current.cod'),
                        spacing: 6,
                        children: [
                          Text(
                            context.tr('tasks_cod'),
                            style: text.titleSmall?.copyWith(
                              color: FleetoraColors.navy,
                            ),
                          ),
                          MoneyText(
                            task.amountToCollect,
                            task.currency,
                            style: text.titleSmall?.copyWith(
                              color: FleetoraColors.navy,
                              fontFeatures: tabular,
                            ),
                          ),
                        ],
                      ),
                    ],
                  ],
                ),
              ),
            ),
          ),
          if (quick.isNotEmpty)
            Padding(
              padding: const EdgeInsetsDirectional.only(start: 4, bottom: 4),
              child: Row(children: quick),
            ),
          if (notice != null)
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 4, 16, 4),
              child: NoticeBox(
                key: const Key('home.current.notice'),
                message: notice,
                tone: StatusTone.warning,
                icon: Icons.error_outlined,
              ),
            ),
          if (plan != null)
            ActionBar(
              key: ValueKey('home.actions.${task.parcelId}.${task.revision}'),
              primary: actionSpec(
                task,
                plan.primary,
                reason: blocked ? context.tr('custody_required') : null,
              ),
              secondary: switch (plan.secondary) {
                final secondary? => actionSpec(task, secondary),
                null => null,
              },
            ),
        ],
      ),
    );
  }
}
