import 'dart:async';

import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../app/localization/copy.dart';
import '../../core/clock.dart';
import '../../core/errors/failure_message.dart';
import '../../core/networking/resilience.dart';
import '../../core/session/driver_session.dart';
import '../../core/widgets/feedback.dart';
import '../../core/widgets/layout.dart';
import '../../core/widgets/list_parts.dart';
import '../../core/widgets/offline_strip.dart';
import '../../core/widgets/surfaces.dart';
import '../custody/pending_custody.dart';
import '../history/data/history.dart';
import '../history/history_controller.dart';
import '../tasks/data/task.dart';
import '../tasks/data/tasks_repository.dart';
import '../tasks/task_row.dart';
import '../tasks/task_summary.dart';
import '../tasks/tasks_list_controller.dart';
import 'current_task_card.dart';
import 'greeting.dart';
import 'location_pill.dart';

/// Home (الرئيسية, owner redesign task), top to bottom: the navy header (the
/// driver's initials and greeting, the location pill, today's progress from
/// `GET /driver/summary/day`), the current task card overlapping it, the
/// next tasks ("التالية", up to 4 rows in one grouped surface), and the
/// Receive parcels tile when parcels wait for the driver. Pull to refresh
/// reloads everything (reads only); the server's order is kept (OD-136).
class HomePage extends ConsumerStatefulWidget {
  const HomePage({super.key});

  @override
  ConsumerState<HomePage> createState() => _HomePageState();
}

/// The open tasks Home reads: all (page 1, the server's order) and those
/// out for delivery (the current task is the first of them).
const _all = TasksQuery();
const _outForDelivery = TasksQuery(status: TaskStatus.outForDelivery);

class _HomePageState extends ConsumerState<HomePage> {
  late final AppLifecycleListener _lifecycle;

  @override
  void initState() {
    super.initState();
    // OD-151: back in the foreground, an old list reloads page 1.
    _lifecycle = AppLifecycleListener(onResume: () => unawaited(_resume()));
  }

  @override
  void dispose() {
    _lifecycle.dispose();
    super.dispose();
  }

  Future<void> _resume() async {
    try {
      final reloaded = await ref
          .read(tasksListProvider(_all).notifier)
          .refreshIfStale(const Duration(seconds: 60));
      if (reloaded) {
        ref
          ..invalidate(tasksListProvider(_outForDelivery))
          ..invalidate(daySummaryProvider)
          ..invalidate(pendingCustodyProvider);
      }
    } on ApiFailure {
      // The list shows its own state.
    }
  }

  Future<void> _refresh() async {
    ref
      ..invalidate(daySummaryProvider)
      ..invalidate(pendingCustodyProvider)
      ..invalidate(taskSummaryProvider)
      ..invalidate(tasksListProvider(_outForDelivery));
    try {
      await ref.read(tasksListProvider(_all).notifier).refresh();
    } on ApiFailure catch (failure) {
      if (!mounted ||
          failure.kind == FailureKind.unauthorized ||
          failure.kind == FailureKind.sessionChanged) {
        return;
      }
      unawaited(HapticFeedback.heavyImpact());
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
    final all = ref.watch(tasksListProvider(_all));
    final out = ref.watch(tasksListProvider(_outForDelivery));
    final sample = ref.watch(tasksSourceProvider) == TasksSource.mock;
    final offline = ref.watch(connectivityProvider) == SyncStatus.offline;
    final items = all.value?.items ?? const <Task>[];
    final outFirst = out.value?.items.firstOrNull;
    final assignedFirst = items
        .where((task) => task.status == TaskStatus.assigned.wire)
        .firstOrNull;
    final current = outFirst ?? assignedFirst;
    final upcoming = [
      for (final task in items)
        if (task.parcelId != current?.parcelId) task,
    ].take(4).toList();
    final loading = all.isLoading && all.value == null;
    final overlap = !offline && (current != null || loading);
    final body = <Widget>[
      if (sample)
        Padding(
          padding: const EdgeInsets.only(top: 16),
          child: NoticeBox(
            message: context.tr('tasks_sample'),
            tone: StatusTone.warning,
          ),
        ),
      if (current != null) ...[
        if (!overlap) const SizedBox(height: 16),
        _Overlap(
          active: overlap,
          child: CurrentTaskCard(
            key: ValueKey('home.current.${current.parcelId}'),
            task: current,
            next: outFirst == null,
            onOpen: () => context.push('/home/${current.parcelId}'),
          ),
        ),
      ] else if (loading)
        _Overlap(
          active: overlap,
          child: CardSkeletons(
            key: const Key('home.skeletons'),
            label: context.tr('tasks_loading'),
          ),
        ),
      _ReceiveTile(top: overlap && current != null ? 0 : 16),
      if (upcoming.isNotEmpty) ...[
        SectionHeader(
          title: context.tr('home_upcoming'),
          action: TextButton(
            key: const Key('home.seeAll'),
            onPressed: () => StatefulNavigationShell.of(context).goBranch(1),
            child: Text(context.tr('home_seeAll')),
          ),
          padding: EdgeInsetsDirectional.fromSTEB(
            4,
            overlap && current != null ? 0 : 16,
            0,
            0,
          ),
        ),
        GroupedSurface(
          key: const Key('home.upcoming'),
          children: [
            for (final task in upcoming)
              TaskRow(
                task: task,
                onOpen: () => context.push('/home/${task.parcelId}'),
              ),
          ],
        ),
      ],
      if (!loading && all.hasError && all.value == null)
        ErrorView(
          error: all.error!,
          onRetry: () => ref.invalidate(tasksListProvider(_all)),
        )
      else if (!loading && items.isEmpty && current == null)
        _EmptyDay(onRefresh: _refresh),
    ];
    return Scaffold(
      body: RefreshIndicator(
        onRefresh: _refresh,
        child: ListView(
          key: const Key('home.list'),
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.only(bottom: 24),
          children: [
            _Header(overlap: overlap),
            const OfflineStrip(),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: Gaps.screen),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: body,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Lifts its child 24dp onto the header above it, keeping its hit area and
/// semantics where it is drawn.
class _Overlap extends StatelessWidget {
  const _Overlap({required this.active, required this.child});
  final bool active;
  final Widget child;

  @override
  Widget build(BuildContext context) => active
      ? Transform.translate(offset: const Offset(0, -24), child: child)
      : child;
}

/// The navy header: initials and greeting with the location pill at the
/// end, then "اليوم", the progress and the COD line. Bottom corners 24.
class _Header extends ConsumerWidget {
  const _Header({required this.overlap});
  final bool overlap;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final driver = ref.watch(sessionProvider).asData?.value;
    final now = ref.watch(clockProvider)();
    final text = Theme.of(context).textTheme;
    final name = driver?.name ?? '';
    final greeting = context
        .tr(greetingKey(now))
        .replaceAll('NAME', firstName(name));
    final stacked = MediaQuery.textScalerOf(context).scale(10) > 13;
    final title = Semantics(
      header: true,
      child: Text(
        greeting,
        key: const Key('home.greeting'),
        style: text.headlineSmall?.copyWith(color: FleetoraColors.surface),
      ),
    );
    return Container(
      key: const Key('home.header'),
      decoration: const BoxDecoration(
        color: FleetoraColors.navy,
        borderRadius: BorderRadius.vertical(bottom: Radius.circular(24)),
      ),
      child: SafeArea(
        bottom: false,
        child: Padding(
          padding: EdgeInsets.fromLTRB(16, 8, 16, overlap ? 48 : 24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              // Large text: the greeting takes its own full line under the
              // avatar and the pill, so it is never cut.
              if (stacked) ...[
                Row(
                  children: [
                    _HeaderAvatar(name: name),
                    const Spacer(),
                    const LocationPill(),
                  ],
                ),
                const SizedBox(height: 8),
                title,
              ] else
                Row(
                  children: [
                    _HeaderAvatar(name: name),
                    const SizedBox(width: 12),
                    Expanded(child: title),
                    const SizedBox(width: 8),
                    const LocationPill(),
                  ],
                ),
              const SizedBox(height: 16),
              const _DayProgress(),
            ],
          ),
        ),
      ),
    );
  }
}

/// The driver's initials on the navy header: a lighter navy circle with a
/// ring, so the letters stay visible. Decorative (the greeting names him).
class _HeaderAvatar extends StatelessWidget {
  const _HeaderAvatar({required this.name});
  final String name;

  @override
  Widget build(BuildContext context) => ExcludeSemantics(
    child: Container(
      key: const Key('home.avatar'),
      width: 40,
      height: 40,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        color: FleetoraColors.navyHover,
        shape: BoxShape.circle,
        border: Border.all(color: FleetoraColors.navyBorder),
      ),
      child: Text(
        initialsOf(name),
        textDirection: RegExp('[؀-ۿ]').hasMatch(name)
            ? TextDirection.rtl
            : TextDirection.ltr,
        textScaler: TextScaler.noScaling,
        style: Theme.of(context).textTheme.titleSmall
            ?.copyWith(color: FleetoraColors.surface),
      ),
    ),
  );
}

/// "اليوم · 3 من 7 تم", a 6dp amber bar on a translucent track and the COD
/// line from the server's strings (hidden without COD). Done is the day's
/// delivered and failed entries; the total adds the open assigned and out
/// for delivery tasks (all server counts).
class _DayProgress extends ConsumerWidget {
  const _DayProgress();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final summary = ref.watch(daySummaryProvider);
    final text = Theme.of(context).textTheme;
    final white = text.titleSmall?.copyWith(color: FleetoraColors.surface);
    final muted = text.bodySmall?.copyWith(
      color: FleetoraColors.navyMuted,
      fontFeatures: tabular,
    );
    final value = summary.value;
    if (value == null) {
      return Semantics(
        key: const Key('home.progress.pending'),
        liveRegion: true,
        child: Text(
          context.tr(
            summary.hasError
                ? 'history_summaryError'
                : 'history_summaryLoading',
          ),
          style: muted,
        ),
      );
    }
    final done = value.deliveredToday + value.failedToday;
    final total = done + value.assigned + value.outForDelivery;
    final cod = hasCod(value);
    final progress = total == 0
        ? context.tr('home_noTasksToday')
        : context
              .tr('home_progress')
              .replaceAll('DONE', '$done')
              .replaceAll('TOTAL', '$total');
    return Column(
      key: const Key('home.progress'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        MergeSemantics(
          child: Row(
            children: [
              Text(context.tr('home_today'), style: white),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  progress,
                  key: const Key('home.progress.text'),
                  textAlign: TextAlign.end,
                  style: white?.copyWith(fontFeatures: tabular),
                ),
              ),
            ],
          ),
        ),
        if (total > 0) ...[
          const SizedBox(height: 8),
          ExcludeSemantics(
            child: ClipRRect(
              borderRadius: BorderRadius.circular(3),
              child: LinearProgressIndicator(
                key: const Key('home.progress.bar'),
                value: done / total,
                minHeight: 6,
                color: FleetoraColors.amber,
                backgroundColor: FleetoraColors.navyBorder,
              ),
            ),
          ),
        ],
        if (cod) ...[
          const SizedBox(height: 8),
          Text(
            context
                .tr('home_codLine')
                .replaceAll(
                  'COLLECTED',
                  formatMoney(value.collectedToday, value.currency),
                )
                .replaceAll(
                  'OPEN',
                  formatMoney(value.expectedOpen, value.currency),
                ),
            key: const Key('home.progress.cod'),
            style: muted,
          ),
        ],
      ],
    );
  }
}

/// Whether the day has any COD to show: something collected today or still
/// to collect (decided from the server's strings, never computed).
bool hasCod(DaySummary summary) =>
    summary.codDeliveriesToday > 0 ||
    summary.expectedOpen.contains(RegExp('[1-9]')) ||
    summary.collectedToday.contains(RegExp('[1-9]'));

/// "استلام الطرود" with the waiting count (OD-233): one 72dp white tile with
/// a 1px border; absent while loading, when nothing waits, on a failed read,
/// for a suspended driver and with sample data. Never an error strip.
class _ReceiveTile extends ConsumerWidget {
  const _ReceiveTile({required this.top});

  /// Space above: none right after the lifted card (it leaves 24dp).
  final double top;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    if (ref.watch(tasksSourceProvider) != TasksSource.api) {
      return const SizedBox.shrink();
    }
    final suspended = ref.watch(
      sessionProvider.select((s) => s.asData?.value?.suspended ?? false),
    );
    final total = ref.watch(pendingCustodyProvider).asData?.value.total ?? 0;
    if (suspended || total == 0) return const SizedBox.shrink();
    final text = Theme.of(context).textTheme;
    final waiting = total == 1
        ? context.tr('custody_stripOne')
        : context.tr('custody_stripMany').replaceAll('COUNT', '$total');
    return Padding(
      padding: EdgeInsets.only(top: top),
      child: Semantics(
        button: true,
        label: '${context.tr('home_receive')}. $waiting',
        onTap: () => context.push('/home/receive'),
        excludeSemantics: true,
        child: Material(
          color: FleetoraColors.surface,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(FleetoraRadius.card),
            side: const BorderSide(color: FleetoraColors.border),
          ),
          clipBehavior: Clip.antiAlias,
          child: InkWell(
            key: const Key('custody.strip'),
            onTap: () => context.push('/home/receive'),
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 72),
              child: Padding(
                padding: const EdgeInsetsDirectional.fromSTEB(16, 12, 8, 12),
                child: Row(
                  children: [
                    const Icon(
                      Icons.inventory_2_outlined,
                      color: FleetoraColors.navy,
                    ),
                    const SizedBox(width: 16),
                    Expanded(
                      child: Text(
                        context.tr('home_receive'),
                        style: text.titleSmall?.copyWith(
                          color: FleetoraColors.navy,
                        ),
                      ),
                    ),
                    Container(
                      key: const Key('custody.strip.label'),
                      constraints: const BoxConstraints(minWidth: 24),
                      padding: const EdgeInsets.symmetric(
                        horizontal: 8,
                        vertical: 2,
                      ),
                      decoration: BoxDecoration(
                        color: FleetoraColors.navy,
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Text(
                        '$total',
                        textAlign: TextAlign.center,
                        style: text.labelMedium?.copyWith(
                          color: FleetoraColors.surface,
                          fontFeatures: tabular,
                        ),
                      ),
                    ),
                    const SizedBox(width: 4),
                    const Icon(
                      Icons.chevron_right_outlined,
                      color: FleetoraColors.mutedForeground,
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// No open task: one monoline icon, a title, a hint and Refresh.
class _EmptyDay extends StatelessWidget {
  const _EmptyDay({required this.onRefresh});
  final Future<void> Function() onRefresh;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 32),
    child: EmptyState(
      key: const Key('home.empty'),
      title: context.tr('home_emptyTitle'),
      hint: context.tr('home_emptyHint'),
      action: StateAction(
        label: context.tr('refresh'),
        icon: Icons.refresh_outlined,
        onPressed: () => unawaited(onRefresh()),
      ),
    ),
  );
}
