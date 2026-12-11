import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../app/localization/copy.dart';
import '../../core/widgets/a11y.dart';
import '../../core/widgets/feedback.dart';
import '../../core/widgets/layout.dart';
import '../tasks/task_details_page.dart'
    show DetailField, TrackingBar, statusKey;
import 'data/history.dart';

const _knownReasons = {
  'CUSTOMER_UNREACHABLE',
  'CUSTOMER_NOT_AVAILABLE',
  'CUSTOMER_REFUSED',
  'CUSTOMER_REQUESTED_RESCHEDULE',
  'WRONG_ADDRESS',
  'ADDRESS_INACCESSIBLE',
  'COD_NOT_AVAILABLE',
  'DAMAGED',
  'OTHER',
};

/// Read-only details of one finished task (OD-175), in the Task details
/// layout (DESIGN_SYSTEM_MOBILE.md §13.4) without the action bar, the
/// phone, the street, the landmark or the map: the history never has them
/// (DRIVER_API_V1 §9.1). Shows only what the list entry carried; nothing
/// is fetched or stored.
class HistoryDetailsPage extends StatelessWidget {
  const HistoryDetailsPage({super.key, required this.item});

  /// Null when the page was opened without its entry (for example after the
  /// app was restored): a calm note with a way back.
  final HistoryItem? item;

  @override
  Widget build(BuildContext context) {
    final item = this.item;
    final tracking = item?.trackingNumber;
    return Scaffold(
      appBar: AppBar(
        title: Text(context.tr('details_title')),
        bottom: tracking == null ? null : TrackingBar(tracking: tracking),
      ),
      body: item == null
          ? EmptyState(
              key: const Key('historyDetails.missing'),
              title: context.tr('history_notAvailable'),
              action: StateAction(
                label: context.tr('history_back'),
                onPressed: () => context.go('/history'),
              ),
            )
          : _Body(item: item),
    );
  }
}

class _Body extends StatelessWidget {
  const _Body({required this.item});
  final HistoryItem item;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final muted = text.bodySmall?.copyWith(
      color: FleetoraColors.mutedForeground,
    );
    final reason = item.failureReason;
    final collected = item.collectedAmount;
    const gap = SizedBox(height: Gaps.cards);
    return ListView(
      key: const Key('historyDetails.body'),
      padding: const EdgeInsets.all(Gaps.screen),
      children: [
        Align(
          alignment: AlignmentDirectional.centerStart,
          child: NamedBadge(
            kind: BadgeKind.outcome,
            status: item.status.wire,
            label: context.tr(statusKey(item.status.wire)),
          ),
        ),
        const SizedBox(height: 8),
        Text(
          '${context.tr('history_finishedAt')}: '
          '${formatDateTime(item.finalizedAt, context.localeName)}',
          key: const Key('historyDetails.finishedAt'),
          style: muted,
        ),
        const SizedBox(height: 12),
        NoticeBox(
          message: context.tr('history_readOnly'),
          icon: Icons.lock_outlined,
        ),
        const SizedBox(height: 16),
        SectionCard(
          label: context.tr('details_recipient'),
          children: [
            Text(
              item.recipientName ?? '—',
              key: const Key('historyDetails.recipientName'),
              style: text.titleSmall?.copyWith(color: FleetoraColors.navy),
            ),
          ],
        ),
        gap,
        SectionCard(
          label: context.tr('details_address'),
          children: [
            DetailField(
              label: context.tr('details_locality'),
              value: item.destinationLocality,
            ),
            DetailField(
              label: context.tr('details_area'),
              value: item.destinationArea,
            ),
            if ((item.destinationLocality ?? '').isEmpty &&
                (item.destinationArea ?? '').isEmpty)
              const Text('—'),
          ],
        ),
        gap,
        SectionCard(
          label: context.tr('tasks_cod'),
          children: [
            if (item.isCod) ...[
              _MoneyField(
                fieldKey: const Key('historyDetails.toCollect'),
                label: context.tr('history_toCollect'),
                amount: item.amountToCollect,
                currency: item.currency,
              ),
              if (collected != null) ...[
                _MoneyField(
                  fieldKey: const Key('historyDetails.collected'),
                  label: context.tr('history_collectedAmount'),
                  amount: collected,
                  currency: item.currency,
                ),
                if (item.collectionMethod == 'CASH')
                  DetailField(
                    label: context.tr('details_codMethod'),
                    value: context.tr('details_cash'),
                  ),
              ] else
                Text(
                  context.tr('history_notCollected'),
                  key: const Key('historyDetails.notCollected'),
                  style: text.bodyMedium?.copyWith(
                    color: FleetoraColors.mutedForeground,
                  ),
                ),
            ] else
              Text(
                context.tr('tasks_noCod'),
                key: const Key('historyDetails.noCod'),
                style: text.bodyMedium?.copyWith(
                  color: FleetoraColors.mutedForeground,
                ),
              ),
          ],
        ),
        if (reason != null) ...[
          gap,
          SectionCard(
            label: context.tr('history_outcome'),
            children: [
              DetailField(
                label: context.tr('history_reason'),
                value: context.tr(
                  _knownReasons.contains(reason)
                      ? 'reason_$reason'
                      : 'reason_unknown',
                ),
              ),
            ],
          ),
        ],
      ],
    );
  }
}

/// A labelled server amount (OD-123), read with the currency's name (OD-165).
class _MoneyField extends StatelessWidget {
  const _MoneyField({
    required this.fieldKey,
    required this.label,
    required this.amount,
    required this.currency,
  });
  final Key fieldKey;
  final String label;
  final String amount;
  final String currency;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 8),
    child: MergeSemantics(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            label,
            style: Theme.of(context).textTheme.bodySmall
                ?.copyWith(color: FleetoraColors.mutedForeground),
          ),
          MoneyText(
            amount,
            currency,
            key: fieldKey,
            style: Theme.of(context).textTheme.titleMedium?.copyWith(
              fontWeight: FontWeight.w600,
              color: FleetoraColors.navy,
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
          ),
        ],
      ),
    ),
  );
}
