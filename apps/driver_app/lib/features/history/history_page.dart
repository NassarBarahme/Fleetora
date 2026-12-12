import 'dart:async';

import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../app/localization/copy.dart';
import '../../core/clock.dart';
import '../../core/errors/failure_message.dart';
import '../../core/widgets/a11y.dart';
import '../../core/widgets/feedback.dart';
import '../../core/widgets/layout.dart';
import '../../core/widgets/list_parts.dart';
import '../../core/widgets/offline_strip.dart';
import '../../core/widgets/surfaces.dart';
import '../tasks/parcel_number.dart';
import '../tasks/task_row.dart' show statusKey;
import '../tasks/task_summary.dart' show FilterTab;
import '../tasks/tracking_number_text.dart';
import 'data/history.dart';
import 'history_controller.dart';
import 'history_dates.dart';

/// History tab (السجل, owner redesign task; OD-175): a light header with the
/// title, the range chip ("اليوم", "7 أيام", "30 يوم", opening a sheet) and
/// Search; today's figures as a compact stats row; ONE segmented control for
/// the outcome with the server totals; then the finished tasks grouped under
/// day headers, each day's rows in one grouped surface. Pages of 25
/// (OD-134), pull to refresh, online only (nothing cached on the phone).
class HistoryPage extends ConsumerStatefulWidget {
  const HistoryPage({super.key});

  @override
  ConsumerState<HistoryPage> createState() => _HistoryPageState();
}

class _HistoryPageState extends ConsumerState<HistoryPage> {
  HistoryRange _range = HistoryRange.today;
  HistoryStatus? _status;

  HistoryQuery get _key => HistoryQuery(range: _range, status: _status);

  /// Pull to refresh: today's summary and page 1 (reads only).
  Future<void> _refresh() async {
    ref.invalidate(daySummaryProvider);
    try {
      await ref.read(historyListProvider(_key).notifier).refresh();
    } on ApiFailure catch (failure) {
      if (!mounted ||
          failure.kind == FailureKind.unauthorized ||
          failure.kind == FailureKind.sessionChanged) {
        return;
      }
      showToast(
        context,
        message: failureMessage(failure, context.tr),
        dismissLabel: context.tr('close'),
        tone: StatusTone.danger,
      );
    }
  }

  Future<void> _pickRange() async {
    final picked = await showRangeSheet(context, _range);
    if (picked != null && mounted) setState(() => _range = picked);
  }

  @override
  Widget build(BuildContext context) {
    final provider = historyListProvider(_key);
    final history = ref.watch(provider);
    final loaded = history.isLoading ? null : history.value;
    final rows = loaded == null
        ? const <HistoryRow<HistoryItem>>[]
        : groupByBusinessDay(loaded.items, (item) => item.finalizedAt);
    final header = <Widget>[
      const Padding(
        padding: EdgeInsets.fromLTRB(Gaps.screen, 16, Gaps.screen, 0),
        child: DaySummaryStats(),
      ),
      _OutcomeTabs(
        status: _status,
        totals: loaded?.totals,
        onStatus: (value) => setState(() => _status = value),
      ),
    ];
    return Scaffold(
      appBar: LightAppBar(
        title: context.tr('history_title'),
        actions: [
          _RangeChip(range: _range, onPressed: _pickRange),
          IconButton(
            key: const Key('history.searchToggle'),
            tooltip: context.tr('history_searchOpen'),
            icon: const Icon(Icons.search_outlined),
            onPressed: () => context.push('/history/search', extra: _range),
          ),
        ],
      ),
      body: Column(
        children: [
          const OfflineStrip(),
          Expanded(
            child: RefreshIndicator(
              onRefresh: _refresh,
              child: loaded != null && rows.isNotEmpty
                  ? HistoryRowsList(
                      state: loaded,
                      query: _key,
                      rows: rows,
                      header: header,
                    )
                  : ListView(
                      physics: const AlwaysScrollableScrollPhysics(),
                      padding: const EdgeInsets.only(bottom: Gaps.screen),
                      children: [
                        ...header,
                        Padding(
                          padding: const EdgeInsets.symmetric(
                            horizontal: Gaps.screen,
                          ),
                          child: switch (history) {
                            _ when history.isLoading => RowSkeletons(
                              key: const Key('history.skeletons'),
                              label: context.tr('history_loading'),
                            ),
                            AsyncError(:final error) => ErrorView(
                              error: error,
                              onRetry: () => ref.invalidate(provider),
                            ),
                            _ => EmptyState(
                              key: const Key('history.empty'),
                              title: context.tr('history_empty'),
                              hint: context.tr('history_emptyHint'),
                            ),
                          },
                        ),
                      ],
                    ),
            ),
          ),
        ],
      ),
    );
  }
}

/// The range at the end of the title row: a small chip with the current
/// range and a chevron; 48dp to touch. Opens [showRangeSheet].
class _RangeChip extends StatelessWidget {
  const _RangeChip({required this.range, required this.onPressed});
  final HistoryRange range;
  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) {
    final label = context.tr('history_range_${range.name}');
    return Semantics(
      button: true,
      label: '${context.tr('history_rangeLabel')}: $label',
      onTap: onPressed,
      excludeSemantics: true,
      child: InkWell(
        key: const Key('history.range'),
        borderRadius: BorderRadius.circular(24),
        onTap: onPressed,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 48),
          child: Center(
            widthFactor: 1,
            child: Container(
              padding: const EdgeInsetsDirectional.fromSTEB(12, 4, 8, 4),
              decoration: BoxDecoration(
                color: FleetoraColors.surface,
                border: Border.all(color: FleetoraColors.border),
                borderRadius: BorderRadius.circular(FleetoraRadius.control),
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    label,
                    key: const Key('history.range.label'),
                    style: Theme.of(context).textTheme.labelMedium
                        ?.copyWith(color: FleetoraColors.navy),
                  ),
                  const SizedBox(width: 4),
                  const Icon(
                    Icons.expand_more_outlined,
                    size: 20,
                    color: FleetoraColors.navy,
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// The range sheet: today, the last 7 days or the last 30 days (OD-175),
/// one 48dp row each, the current one checked.
Future<HistoryRange?> showRangeSheet(
  BuildContext context,
  HistoryRange current,
) => showModalBottomSheet<HistoryRange>(
  context: context,
  showDragHandle: true,
  backgroundColor: FleetoraColors.surface,
  shape: const RoundedRectangleBorder(
    borderRadius: BorderRadius.vertical(
      top: Radius.circular(FleetoraRadius.card),
    ),
  ),
  builder: (context) {
    final text = Theme.of(context).textTheme;
    return SafeArea(
      child: Column(
        key: const Key('history.rangeSheet'),
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
            child: Semantics(
              header: true,
              child: Text(
                context.tr('history_rangeLabel'),
                style: text.titleMedium?.copyWith(color: FleetoraColors.navy),
              ),
            ),
          ),
          for (final value in HistoryRange.values)
            Semantics(
              button: true,
              selected: value == current,
              inMutuallyExclusiveGroup: true,
              child: InkWell(
                key: Key('history.range.${value.name}'),
                onTap: () => Navigator.of(context).pop(value),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(minHeight: 48),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 16),
                    child: Row(
                      children: [
                        Expanded(
                          child: Text(
                            context.tr('history_range_${value.name}'),
                            style: text.bodyLarge?.copyWith(
                              color: FleetoraColors.navy,
                              fontWeight: value == current
                                  ? FontWeight.w600
                                  : FontWeight.w400,
                            ),
                          ),
                        ),
                        if (value == current)
                          const Icon(
                            Icons.check_outlined,
                            color: FleetoraColors.navy,
                          ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          const SizedBox(height: 8),
        ],
      ),
    );
  },
);

/// The outcome filter with the server's totals (never counted on the phone).
class _OutcomeTabs extends StatelessWidget {
  const _OutcomeTabs({
    required this.status,
    required this.totals,
    required this.onStatus,
  });
  final HistoryStatus? status;
  final HistoryTotals? totals;
  final ValueChanged<HistoryStatus?> onStatus;

  @override
  Widget build(BuildContext context) {
    final statuses = <(String, HistoryStatus?)>[
      ('ALL', null),
      for (final value in HistoryStatus.values) (value.wire, value),
    ];
    return Semantics(
      container: true,
      explicitChildNodes: true,
      label: context.tr('history_statusLabel'),
      child: SingleChildScrollView(
        key: const Key('history.filters'),
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
        child: Row(
          children: [
            for (final (key, value) in statuses)
              FilterTab(
                tabKey: Key('history.filter.$key'),
                countKey: Key('history.total.$key'),
                label: context.tr('history_tab_$key'),
                count: totals?.of(value),
                selected: value == status,
                onTap: () => onStatus(value),
              ),
          ],
        ),
      ),
    );
  }
}

/// History rows of one query under their day headers: each day's rows form
/// one grouped surface. Next pages load when the footer scrolls into view.
class HistoryRowsList extends ConsumerWidget {
  const HistoryRowsList({
    super.key,
    required this.state,
    required this.query,
    required this.rows,
    this.header = const [],
    this.openPath = '/history/entry',
  });
  final HistoryListState state;
  final HistoryQuery query;
  final List<HistoryRow<HistoryItem>> rows;
  final List<Widget> header;

  /// Where an entry opens (inside the tab, or above the search screen).
  final String openPath;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final controller = ref.read(historyListProvider(query).notifier);
    final footer = state.loadMoreError != null || state.hasMore;
    final first = header.length;
    final today = businessDateOf(ref.read(clockProvider)());
    bool isDay(int index) =>
        index < 0 || index >= rows.length || rows[index] is HistoryDayRow;
    return ListView.builder(
      key: const Key('history.list'),
      physics: const AlwaysScrollableScrollPhysics(),
      keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
      padding: EdgeInsets.only(top: first == 0 ? 8 : 0, bottom: Gaps.screen),
      itemCount: first + rows.length + (footer ? 1 : 0),
      itemBuilder: (context, position) {
        if (position < first) return header[position];
        final index = position - first;
        if (index < rows.length) {
          return switch (rows[index]) {
            HistoryDayRow(:final day) => _DayHeader(day: day, today: today),
            HistoryEntryRow(:final entry) => Padding(
              padding: const EdgeInsets.symmetric(horizontal: Gaps.screen),
              child: GroupedRowFrame(
                first: isDay(index - 1),
                last: isDay(index + 1),
                child: HistoryEntryTile(
                  key: ValueKey('history.${entry.id}'),
                  item: entry,
                  onOpen: () => context.push(openPath, extra: entry),
                ),
              ),
            ),
          };
        }
        final error = state.loadMoreError;
        if (error != null) {
          return Padding(
            padding: const EdgeInsets.symmetric(horizontal: Gaps.screen),
            child: FooterRetry(
              key: const Key('history.footer.retry'),
              message: failureMessage(error, context.tr),
              onRetry: controller.retryMore,
            ),
          );
        }
        if (!state.loadingMore) {
          WidgetsBinding.instance.addPostFrameCallback(
            (_) => controller.loadMore(),
          );
        }
        return LoadingState(
          key: const Key('history.footer.loading'),
          label: context.tr('history_loadingMore'),
        );
      },
    );
  }
}

class _DayHeader extends StatelessWidget {
  const _DayHeader({required this.day, required this.today});
  final String day;
  final String today;

  @override
  Widget build(BuildContext context) => SectionLabel(
    historyDayHeader(
      day: day,
      today: today,
      todayLabel: context.tr('history_today'),
      yesterdayLabel: context.tr('history_yesterday'),
    ),
    key: ValueKey('history.day.$day'),
    padding: const EdgeInsetsDirectional.fromSTEB(20, 16, 20, 8),
  );
}

/// Today's figures (`GET /driver/summary/day`, OD-174) as a compact row of
/// three: delivered, failed and collected today; values 20 semibold with
/// tabular figures over small labels, no box. Each figure is one TalkBack
/// stop. Loading keeps the height; a failure says so with Try again, never
/// zeros.
class DaySummaryStats extends ConsumerWidget {
  const DaySummaryStats({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final summary = ref.watch(daySummaryProvider);
    final text = Theme.of(context).textTheme;
    final muted = text.bodySmall?.copyWith(
      color: FleetoraColors.mutedForeground,
    );
    return Semantics(
      key: const Key('history.summary'),
      container: true,
      label: context.tr('history_summaryTitle'),
      explicitChildNodes: true,
      child: switch (summary) {
        AsyncData(:final value) => _Figures(
          figures: [
            (
              'delivered',
              context.tr('history_delivered'),
              '${value.deliveredToday}',
              null,
            ),
            (
              'failed',
              context.tr('history_failed'),
              '${value.failedToday}',
              null,
            ),
            (
              'collected',
              context.tr('history_collected'),
              formatMoney(value.collectedToday, value.currency),
              moneySemantics(context, value.collectedToday, value.currency),
            ),
          ],
        ),
        AsyncError() => Row(
          children: [
            Expanded(
              child: Text(
                context.tr('history_summaryError'),
                key: const Key('history.summary.error'),
                style: muted,
              ),
            ),
            TextButton(
              key: const Key('history.summary.retry'),
              onPressed: () => ref.invalidate(daySummaryProvider),
              child: Text(context.tr('retry')),
            ),
          ],
        ),
        _ => Semantics(
          key: const Key('history.summary.loading'),
          liveRegion: true,
          child: SizedBox(
            height: 48,
            child: Align(
              alignment: AlignmentDirectional.centerStart,
              child: Text(context.tr('history_summaryLoading'), style: muted),
            ),
          ),
        ),
      },
    );
  }
}

class _Figures extends StatelessWidget {
  const _Figures({required this.figures});
  final List<(String, String, String, String?)> figures;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final value = text.titleLarge?.copyWith(
      color: FleetoraColors.navy,
      fontFeatures: tabular,
    );
    final label = text.bodySmall?.copyWith(
      color: FleetoraColors.mutedForeground,
    );
    // Above 140% text one figure per line, label at the start and value at
    // the end, so an amount never breaks from its sign.
    final stacked = MediaQuery.textScalerOf(context).scale(10) > 14;
    Widget figure((String, String, String, String?) f) => Semantics(
      key: Key('history.summary.${f.$1}'),
      label: '${f.$2}: ${f.$4 ?? f.$3}',
      excludeSemantics: true,
      child: stacked
          ? Padding(
              padding: const EdgeInsets.symmetric(vertical: 4),
              child: Row(
                children: [
                  Expanded(child: Text(f.$2, style: label)),
                  Text(f.$3, textDirection: TextDirection.ltr, style: value),
                ],
              ),
            )
          : Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  f.$3,
                  textDirection: TextDirection.ltr,
                  maxLines: 1,
                  softWrap: false,
                  style: value,
                ),
                Text(f.$2, style: label),
              ],
            ),
    );
    if (stacked) {
      return Column(children: [for (final f in figures) figure(f)]);
    }
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        for (final (index, f) in figures.indexed) ...[
          if (index > 0) const SizedBox(width: 24),
          Flexible(child: figure(f)),
        ],
      ],
    );
  }
}

/// One finished task as a row: the outcome dot, the recipient's name, the
/// place, the outcome in words with the finish time, and for a COD parcel
/// the collection result at the end ("حُصّل 480 ₪" or "لم يُحصّل"). Opens the
/// read-only details.
class HistoryEntryTile extends StatelessWidget {
  const HistoryEntryTile({super.key, required this.item, required this.onOpen});
  final HistoryItem item;
  final VoidCallback onOpen;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final muted = text.bodySmall?.copyWith(
      color: FleetoraColors.mutedForeground,
      fontFeatures: tabular,
    );
    final tracking = item.trackingNumber;
    final place = [item.destinationLocality, item.destinationArea]
        .whereType<String>()
        .where((part) => part.trim().isNotEmpty)
        .map(
          (part) =>
              '${String.fromCharCode(0x2068)}$part${String.fromCharCode(0x2069)}',
        )
        .join(' · ');
    final outcome = context.tr(statusKey(item.status.wire));
    final time = formatTime(item.finalizedAt, context.localeName);
    final collected = item.collectedAmount;
    final collection = !item.isCod
        ? null
        : collected == null
        ? context.tr('history_notCollected')
        : context
              .tr('history_collectedPill')
              .replaceAll(
                'AMOUNT',
                ltrIsolate(formatMoney(collected, item.currency)),
              );
    // Large text: the collection result takes its own line in the column.
    final inline =
        collection != null && MediaQuery.textScalerOf(context).scale(10) > 13;
    final collectionText = collection == null
        ? null
        : Text(
            collection,
            key: const Key('historyCard.collection'),
            style: text.labelLarge?.copyWith(
              color: collected == null
                  ? FleetoraColors.mutedForeground
                  : FleetoraColors.success.foreground,
              fontFeatures: tabular,
            ),
          );
    final spoken = [
      item.recipientName ?? '—',
      if (place.isNotEmpty) place,
      context.tr('a11y_outcome').replaceAll('VALUE', outcome),
      time,
      if (tracking != null) trackingNumberSemantics(context, tracking),
      if (item.isCod)
        collected == null
            ? context.tr('history_notCollected')
            : context
                  .tr('history_collectedPill')
                  .replaceAll(
                    'AMOUNT',
                    moneySemantics(context, collected, item.currency),
                  ),
    ].join('. ');
    return Semantics(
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
                  padding: EdgeInsets.only(
                    top: MediaQuery.textScalerOf(context).scale(16) * 0.7 - 4,
                  ),
                  child: StatusDot(status: item.status.wire),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        item.recipientName ?? '—',
                        key: const Key('historyCard.name'),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: text.titleSmall?.copyWith(
                          color: FleetoraColors.navy,
                        ),
                      ),
                      if (place.isNotEmpty) ...[
                        const SizedBox(height: 2),
                        Text(
                          place,
                          key: const Key('historyCard.place'),
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: text.bodyMedium?.copyWith(
                            color: FleetoraColors.mutedForeground,
                          ),
                        ),
                      ],
                      const SizedBox(height: 4),
                      Wrap(
                        spacing: 8,
                        runSpacing: 2,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: [
                          Text(
                            outcome,
                            style: text.labelMedium?.copyWith(
                              color: FleetoraColors.toneColors(
                                statusTone(item.status.wire),
                              ).foreground,
                            ),
                          ),
                          Text(
                            time,
                            key: const Key('historyCard.time'),
                            style: muted,
                          ),
                          if (tracking != null)
                            Text(
                              shortTrackingNumber(tracking),
                              key: const Key('historyCard.tracking'),
                              maxLines: 1,
                              softWrap: false,
                              textDirection: TextDirection.ltr,
                              style: muted,
                            ),
                        ],
                      ),
                      if (inline) ...[
                        const SizedBox(height: 4),
                        collectionText!,
                      ],
                    ],
                  ),
                ),
                if (collectionText != null && !inline) ...[
                  const SizedBox(width: 8),
                  Padding(
                    padding: const EdgeInsets.only(top: 2),
                    child: collectionText,
                  ),
                ],
                const ExcludeSemantics(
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
