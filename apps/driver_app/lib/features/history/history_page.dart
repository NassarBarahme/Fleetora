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
import '../tasks/data/tasks_repository.dart';
import '../tasks/task_details_page.dart' show statusKey;
import '../tasks/task_summary.dart' show FilterTab;
import '../tasks/tasks_page.dart' show BadgeTrackingRow, searchDebounce;
import '../tasks/parcel_number.dart' show ltrIsolate;
import '../tasks/tracking_number_text.dart';
import 'data/history.dart';
import 'history_controller.dart';
import 'history_dates.dart';

/// History tab (OD-175, DESIGN_SYSTEM_MOBILE.md §14): the navy app bar with
/// Search; today's summary card; one scrollable tab row with the period
/// (Today, 7 days, 30 days) and the outcome (All, Delivered, Failed, with
/// the server totals); the search field when opened; then the finished
/// tasks grouped under day headers, newest first as the server sends them.
/// Online only: nothing is stored on the phone.
class HistoryPage extends ConsumerStatefulWidget {
  const HistoryPage({super.key});
  @override
  ConsumerState<HistoryPage> createState() => _HistoryPageState();
}

class _HistoryPageState extends ConsumerState<HistoryPage> {
  HistoryRange _range = HistoryRange.today;
  HistoryStatus? _status;
  final _search = TextEditingController();
  final _searchKey = GlobalKey();
  String _query = '';
  String? _applied;
  Timer? _debounce;
  bool _searchOpen = false;

  HistoryQuery get _key =>
      HistoryQuery(range: _range, status: _status, search: _applied);

  @override
  void initState() {
    super.initState();
    _search.addListener(() {
      if (_search.text == _query) return;
      setState(() => _query = _search.text);
      _debounce?.cancel();
      final next = searchQueryOrNull(_search.text);
      if (_search.text.trim().isEmpty) {
        if (_applied != null) setState(() => _applied = null);
        return;
      }
      _debounce = Timer(searchDebounce, () {
        if (mounted && next != _applied) setState(() => _applied = next);
      });
    });
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _search.dispose();
    super.dispose();
  }

  /// Pull-to-refresh: today's summary and page 1 (reads only).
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

  @override
  Widget build(BuildContext context) {
    final provider = historyListProvider(_key);
    final history = ref.watch(provider);
    final loaded = history.isLoading ? null : history.value;
    final searching = _applied != null;
    final rows = loaded == null
        ? const <HistoryRow<HistoryItem>>[]
        : groupByBusinessDay(loaded.items, (item) => item.finalizedAt);
    final header = _header(context, loaded);
    return Scaffold(
      appBar: AppBar(
        title: Text(context.tr('history_title')),
        actions: [
          IconButton(
            key: const Key('history.searchToggle'),
            tooltip: context.tr(
              _searchOpen ? 'history_searchClose' : 'history_searchOpen',
            ),
            isSelected: _searchOpen,
            icon: Icon(
              _searchOpen ? Icons.search_off_outlined : Icons.search_outlined,
            ),
            onPressed: () => setState(() => _searchOpen = !_searchOpen),
          ),
          const SizedBox(width: 4),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: _refresh,
        child: loaded != null && rows.isNotEmpty
            ? _HistoryList(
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
                  switch (history) {
                    _ when history.isLoading => CardSkeletons(
                      key: const Key('history.skeletons'),
                      label: context.tr('history_loading'),
                    ),
                    AsyncError(:final error) => ErrorView(
                      error: error,
                      onRetry: () => ref.invalidate(provider),
                    ),
                    _ when searching => EmptyState(
                      key: const Key('history.searchEmpty'),
                      title: context.tr('history_searchEmpty'),
                      action: StateAction(
                        label: context.tr('tasks_searchClear'),
                        onPressed: _search.clear,
                      ),
                    ),
                    _ => EmptyState(
                      key: const Key('history.empty'),
                      title: context.tr('history_empty'),
                      hint: context.tr('history_emptyHint'),
                    ),
                  },
                ],
              ),
      ),
    );
  }

  List<Widget> _header(BuildContext context, HistoryListState? loaded) {
    final caption = Theme.of(context).textTheme.bodySmall
        ?.copyWith(color: FleetoraColors.mutedForeground);
    final query = _query.trim();
    final updatedAt = loaded?.updatedAt;
    return [
      const Padding(
        padding: EdgeInsets.fromLTRB(Gaps.screen, Gaps.screen, Gaps.screen, 0),
        child: DaySummaryCard(),
      ),
      _HistoryTabs(
        range: _range,
        status: _status,
        totals: loaded?.totals,
        onRange: (range) => setState(() => _range = range),
        onStatus: (status) => setState(() => _status = status),
      ),
      if (_searchOpen)
        KeyedSubtree(
          key: _searchKey,
          child: SearchField(
            controller: _search,
            fieldKey: const Key('history.search'),
            clearKey: const Key('history.search.clear'),
            label: context.tr('history_searchLabel'),
            hint: context.tr('history_searchHint'),
          ),
        )
      else if (query.isNotEmpty)
        Padding(
          padding: const EdgeInsetsDirectional.fromSTEB(12, 0, 16, 4),
          child: Align(
            alignment: AlignmentDirectional.centerStart,
            child: InputChip(
              key: const Key('history.search.chip'),
              label: Text(
                context.tr('tasks_searchChip').replaceAll('QUERY', query),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
              onPressed: () => setState(() => _searchOpen = true),
              onDeleted: _search.clear,
              deleteButtonTooltipMessage: context.tr('tasks_searchChipClear'),
              deleteIcon: const Icon(Icons.close_outlined, size: 18),
              backgroundColor: FleetoraColors.primarySubtle,
              side: const BorderSide(color: FleetoraColors.border),
              materialTapTargetSize: MaterialTapTargetSize.padded,
            ),
          ),
        ),
      if (_searchOpen && query.isNotEmpty && searchQueryOrNull(query) == null)
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 4),
          child: Text(
            context.tr('tasks_searchMin'),
            key: const Key('history.search.min'),
            style: caption,
          ),
        ),
      if (loaded != null)
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: updatedAt == null
                    ? const SizedBox.shrink()
                    : Text(
                        context
                            .tr('tasks_updated')
                            .replaceAll(
                              'TIME',
                              formatTime(updatedAt, context.localeName),
                            ),
                        key: const Key('history.updated'),
                        style: caption,
                      ),
              ),
              const SizedBox(width: 8),
              Text(
                context
                    .tr('tasks_results')
                    .replaceAll('COUNT', '${loaded.total}'),
                key: const Key('history.results'),
                style: caption,
              ),
            ],
          ),
        ),
    ];
  }
}

/// One horizontally scrollable row (OD-175): the period pills, a divider,
/// then the outcome pills with the server totals for the period and search.
class _HistoryTabs extends StatelessWidget {
  const _HistoryTabs({
    required this.range,
    required this.status,
    required this.totals,
    required this.onRange,
    required this.onStatus,
  });
  final HistoryRange range;
  final HistoryStatus? status;
  final HistoryTotals? totals;
  final ValueChanged<HistoryRange> onRange;
  final ValueChanged<HistoryStatus?> onStatus;

  @override
  Widget build(BuildContext context) {
    final statuses = <(String, HistoryStatus?)>[
      ('ALL', null),
      for (final value in HistoryStatus.values) (value.wire, value),
    ];
    return SingleChildScrollView(
      key: const Key('history.filters'),
      scrollDirection: Axis.horizontal,
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      child: Row(
        children: [
          Semantics(
            container: true,
            explicitChildNodes: true,
            label: context.tr('history_rangeLabel'),
            child: Row(
              children: [
                for (final value in HistoryRange.values)
                  FilterTab(
                    tabKey: Key('history.range.${value.name}'),
                    countKey: Key('history.range.${value.name}.count'),
                    label: context.tr('history_range_${value.name}'),
                    count: null,
                    selected: value == range,
                    onTap: () => onRange(value),
                  ),
              ],
            ),
          ),
          const SizedBox(
            height: 24,
            child: VerticalDivider(width: 16, color: FleetoraColors.border),
          ),
          Semantics(
            container: true,
            explicitChildNodes: true,
            label: context.tr('history_statusLabel'),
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
        ],
      ),
    );
  }
}

class _HistoryList extends ConsumerWidget {
  const _HistoryList({
    required this.state,
    required this.query,
    required this.rows,
    required this.header,
  });
  final HistoryListState state;
  final HistoryQuery query;
  final List<HistoryRow<HistoryItem>> rows;
  final List<Widget> header;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final controller = ref.read(historyListProvider(query).notifier);
    final footer = state.loadMoreError != null || state.hasMore;
    final first = header.length;
    final today = businessDateOf(ref.read(clockProvider)());
    return ListView.builder(
      key: const Key('history.list'),
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.only(bottom: Gaps.screen),
      itemCount: first + rows.length + (footer ? 1 : 0),
      itemBuilder: (context, position) {
        if (position < first) return header[position];
        final index = position - first;
        if (index < rows.length) {
          return switch (rows[index]) {
            HistoryDayRow(:final day) => _DayHeader(day: day, today: today),
            HistoryEntryRow(:final entry) => Padding(
              padding: const EdgeInsets.fromLTRB(
                Gaps.screen,
                0,
                Gaps.screen,
                Gaps.cards,
              ),
              child: HistoryCard(
                key: ValueKey('history.${entry.id}'),
                item: entry,
                onOpen: () => context.push('/history/entry', extra: entry),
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
    padding: const EdgeInsetsDirectional.fromSTEB(20, 4, 20, 8),
  );
}

/// Today's figures (OD-175, DRIVER_API_V1 §9.3): delivered, failed, the
/// amount collected today and what is still to collect on open COD tasks.
/// Server numbers and money strings only; nothing is added on the phone.
class DaySummaryCard extends ConsumerWidget {
  const DaySummaryCard({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final summary = ref.watch(daySummaryProvider);
    final text = Theme.of(context).textTheme;
    return SectionCard(
      key: const Key('history.summary'),
      label: context.tr('history_summaryTitle'),
      children: [
        switch (summary) {
          AsyncData(:final value) when !summary.isLoading => _Figures(
            figures: [
              (
                'delivered',
                context.tr('history_delivered'),
                Text(
                  '${value.deliveredToday}',
                  textDirection: TextDirection.ltr,
                ),
                '${value.deliveredToday}',
              ),
              (
                'failed',
                context.tr('history_failed'),
                Text('${value.failedToday}', textDirection: TextDirection.ltr),
                '${value.failedToday}',
              ),
              (
                'collected',
                context.tr('history_collected'),
                MoneyText(value.collectedToday, value.currency),
                moneySemantics(context, value.collectedToday, value.currency),
              ),
              (
                'expected',
                context.tr('history_expected'),
                MoneyText(value.expectedOpen, value.currency),
                moneySemantics(context, value.expectedOpen, value.currency),
              ),
            ],
          ),
          AsyncError() when !summary.isLoading => Row(
            children: [
              Expanded(
                child: Text(
                  context.tr('history_summaryError'),
                  key: const Key('history.summary.error'),
                  style: text.bodyMedium?.copyWith(
                    color: FleetoraColors.mutedForeground,
                  ),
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
            label: context.tr('history_summaryLoading'),
            excludeSemantics: true,
            child: const SizedBox(height: 88),
          ),
        },
      ],
    );
  }
}

class _Figures extends StatelessWidget {
  const _Figures({required this.figures});

  /// (key, label, value widget, value as read by TalkBack).
  final List<(String, String, Widget, String)> figures;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final valueStyle = text.titleMedium?.copyWith(
      fontWeight: FontWeight.w600,
      color: FleetoraColors.navy,
      fontFeatures: const [FontFeature.tabularFigures()],
    );
    Widget figure((String, String, Widget, String) f) => MergeSemantics(
      child: Semantics(
        label: '${f.$2}: ${f.$4}',
        excludeSemantics: true,
        child: Column(
          key: Key('history.summary.${f.$1}'),
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            DefaultTextStyle.merge(style: valueStyle, child: f.$3),
            const SizedBox(height: 2),
            Text(
              f.$2,
              style: text.bodySmall?.copyWith(
                color: FleetoraColors.mutedForeground,
              ),
            ),
          ],
        ),
      ),
    );
    // Large text: one figure per line, label at the start and the value at
    // the end, so an amount never breaks between its digits and its sign.
    if (MediaQuery.textScalerOf(context).scale(16) > 16 * 1.4) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (final (i, f) in figures.indexed) ...[
            if (i > 0) const Divider(height: 16, color: FleetoraColors.border),
            MergeSemantics(
              child: Semantics(
                label: '${f.$2}: ${f.$4}',
                excludeSemantics: true,
                child: Wrap(
                  key: Key('history.summary.${f.$1}'),
                  alignment: WrapAlignment.spaceBetween,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  spacing: 8,
                  runSpacing: 4,
                  children: [
                    Text(
                      f.$2,
                      style: text.bodyMedium?.copyWith(
                        color: FleetoraColors.mutedForeground,
                      ),
                    ),
                    DefaultTextStyle.merge(
                      style: valueStyle,
                      softWrap: false,
                      child: f.$3,
                    ),
                  ],
                ),
              ),
            ),
          ],
        ],
      );
    }
    // Two columns: never four figures squeezed into one line.
    return Column(
      children: [
        for (var i = 0; i < figures.length; i += 2) ...[
          if (i > 0) const SizedBox(height: 12),
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(child: figure(figures[i])),
              const SizedBox(width: 12),
              Expanded(
                child: i + 1 < figures.length
                    ? figure(figures[i + 1])
                    : const SizedBox.shrink(),
              ),
            ],
          ),
        ],
      ],
    );
  }
}

/// One finished task (OD-175), in four rows:
/// A. the outcome badge (icon + text) and the tracking number, muted;
/// B. the recipient's name; C. locality · area;
/// D. the finish time at the start and, for a COD parcel, "حُصّل 480 ₪" or
///    "لم يُحصّل" at the end. The whole card opens the read-only details.
class HistoryCard extends StatelessWidget {
  const HistoryCard({super.key, required this.item, required this.onOpen});
  final HistoryItem item;
  final VoidCallback onOpen;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final muted = text.bodySmall?.copyWith(
      color: FleetoraColors.mutedForeground,
    );
    final tracking = item.trackingNumber;
    final place = [
      item.destinationLocality,
      item.destinationArea,
    ].whereType<String>().where((part) => part.trim().isNotEmpty).join(' · ');
    return Card(
      margin: EdgeInsets.zero,
      clipBehavior: Clip.antiAlias,
      child: MergeSemantics(
        child: Semantics(
          button: true,
          child: InkWell(
            onTap: onOpen,
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  BadgeTrackingRow(
                    // A Wrap sizes the badge to its text (never stretched).
                    badges: Wrap(
                      children: [
                        NamedBadge(
                          kind: BadgeKind.outcome,
                          status: item.status.wire,
                          label: context.tr(statusKey(item.status.wire)),
                        ),
                      ],
                    ),
                    tracking: tracking == null
                        ? Text('—', style: muted)
                        : TrackingNumberText(
                            tracking,
                            textKey: const Key('historyCard.tracking'),
                            alignment: AlignmentDirectional.centerEnd,
                          ),
                    badgeLabels: [context.tr(statusKey(item.status.wire))],
                    trackingLabel: tracking == null
                        ? '—'
                        : trackingNumberText(tracking),
                  ),
                  const SizedBox(height: 12),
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
                    const SizedBox(height: 4),
                    Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Padding(
                          padding: EdgeInsets.only(top: 2),
                          child: Icon(
                            Icons.location_on_outlined,
                            size: 16,
                            color: FleetoraColors.mutedForeground,
                          ),
                        ),
                        const SizedBox(width: 4),
                        Expanded(
                          child: Text(
                            place,
                            key: const Key('historyCard.place'),
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: text.bodyMedium?.copyWith(
                              color: FleetoraColors.mutedForeground,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ],
                  const SizedBox(height: 12),
                  const Divider(
                    height: 1,
                    thickness: 1,
                    color: FleetoraColors.border,
                  ),
                  const SizedBox(height: 8),
                  Wrap(
                    alignment: WrapAlignment.spaceBetween,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          const Icon(
                            Icons.schedule_outlined,
                            size: 16,
                            color: FleetoraColors.mutedForeground,
                          ),
                          const SizedBox(width: 4),
                          Text(
                            formatTime(item.finalizedAt, context.localeName),
                            key: const Key('historyCard.time'),
                            style: muted?.copyWith(
                              fontFeatures: const [
                                FontFeature.tabularFigures(),
                              ],
                            ),
                          ),
                        ],
                      ),
                      if (item.isCod) HistoryCollectionPill(item: item),
                    ],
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

/// "حُصّل 480 ₪" (success tint) or "لم يُحصّل" (neutral) for a COD entry;
/// the amount is the server's string (OD-123), read with its currency name.
class HistoryCollectionPill extends StatelessWidget {
  const HistoryCollectionPill({super.key, required this.item});
  final HistoryItem item;

  @override
  Widget build(BuildContext context) {
    final collected = item.collectedAmount;
    final tone = collected == null
        ? FleetoraColors.toneColors(StatusTone.neutral)
        : FleetoraColors.toneColors(StatusTone.success);
    final style = Theme.of(context).textTheme.labelLarge?.copyWith(
      color: tone.foreground,
      fontFeatures: const [FontFeature.tabularFigures()],
    );
    final label = collected == null
        ? context.tr('history_notCollected')
        : context
              .tr('history_collectedPill')
              // The amount keeps its left-to-right order inside RTL text.
              .replaceAll(
                'AMOUNT',
                ltrIsolate(formatMoney(collected, item.currency)),
              );
    final spoken = collected == null
        ? label
        : context
              .tr('history_collectedPill')
              .replaceAll(
                'AMOUNT',
                moneySemantics(context, collected, item.currency),
              );
    return Container(
      key: const Key('historyCard.collection'),
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(
        color: tone.background,
        border: Border.all(color: tone.border),
        borderRadius: BorderRadius.circular(999),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(
            collected == null
                ? Icons.money_off_outlined
                : Icons.payments_outlined,
            size: 16,
            color: tone.foreground,
          ),
          const SizedBox(width: 6),
          Flexible(
            child: Text(label, semanticsLabel: spoken, style: style),
          ),
        ],
      ),
    );
  }
}
