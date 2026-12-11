import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../app/localization/copy.dart';
import '../../core/errors/failure_message.dart';
import '../../core/widgets/a11y.dart';
import '../../core/widgets/feedback.dart';
import '../../core/widgets/layout.dart';
import '../location/sharing_card.dart';
import 'data/task.dart';
import 'data/tasks_repository.dart';
import 'task_launch.dart';
import 'task_search.dart';
import 'task_summary.dart';
import 'tasks_list_controller.dart';
import 'tracking_number_text.dart';

/// Tasks tab (DESIGN_SYSTEM_MOBILE.md §8.1, §13; OD-166), top to bottom: the
/// navy app bar with Search and Refresh, the location strip, one tab row
/// that is both the status filter and the server counts (OD-154), the
/// search field when opened, a meta line, then the cards. The server's order
/// (OD-136, never re-sorted), infinite scroll with a footer loader or retry
/// row (OD-134) and pull-to-refresh are unchanged. The search covers the
/// loaded tasks only (the API has no search parameter).
class TasksPage extends ConsumerStatefulWidget {
  const TasksPage({super.key});
  @override
  ConsumerState<TasksPage> createState() => _TasksPageState();
}

/// OD-151: back in the foreground, a list older than this reloads page 1.
const foregroundRefreshAge = Duration(seconds: 60);

class _TasksPageState extends ConsumerState<TasksPage> {
  TaskStatus? _filter;
  late final AppLifecycleListener _lifecycle;
  final _search = TextEditingController();

  /// Keeps the field (text, focus, keyboard) when the body switches between
  /// the list and the no-match state.
  final _searchKey = GlobalKey();

  /// The query the list was last filtered with.
  String _query = '';

  /// The search field is hidden until the app bar's Search opens it.
  bool _searchOpen = false;

  @override
  void initState() {
    super.initState();
    // Only a new query rebuilds the list; moving the cursor or selecting
    // text in the field does not.
    _search.addListener(() {
      if (_search.text != _query) setState(() => _query = _search.text);
    });
    _lifecycle = AppLifecycleListener(
      onResume: () => _report(() async {
        final reloaded = await ref
            .read(tasksListProvider(_filter).notifier)
            .refreshIfStale(foregroundRefreshAge);
        if (reloaded) ref.invalidate(taskSummaryProvider);
      }()),
    );
  }

  @override
  void dispose() {
    _lifecycle.dispose();
    _search.dispose();
    super.dispose();
  }

  /// Pull-to-refresh and the app bar Refresh: page 1 and the summary totals
  /// again (reads only).
  Future<void> _refresh() {
    ref.invalidate(taskSummaryProvider);
    return _report(ref.read(tasksListProvider(_filter).notifier).refresh());
  }

  /// A failed reload keeps the loaded tasks and says why in a toast.
  Future<void> _report(Future<void> reload) async {
    try {
      await reload;
    } on ApiFailure catch (failure) {
      // An ended session already shows the OD-61 notice on sign-in.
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

  void _toggleSearch() => setState(() => _searchOpen = !_searchOpen);

  @override
  Widget build(BuildContext context) {
    final provider = tasksListProvider(_filter);
    final tasks = ref.watch(provider);
    final sample = ref.watch(tasksSourceProvider) == TasksSource.mock;
    final updatedAt = tasks.value?.updatedAt;
    final query = _query;
    final searching = query.trim().isNotEmpty;
    final loaded = tasks.value;
    final visible = loaded == null
        ? const <Task>[]
        : [
            for (final task in loaded.items)
              if (matchesTask(task, query)) task,
          ];
    final partial = searching && (loaded?.hasMore ?? false);
    // Filtered: the server's total; searched: the loaded matches.
    final results = loaded == null
        ? null
        : searching
        ? visible.length
        : _filter != null
        ? loaded.total
        : null;
    final header = _header(
      context,
      sample,
      updatedAt,
      partial: partial,
      results: results,
    );
    return Scaffold(
      appBar: AppBar(
        title: Text(context.tr('tasks_title')),
        actions: [
          IconButton(
            key: const Key('tasks.searchToggle'),
            tooltip: context.tr(
              _searchOpen ? 'tasks_searchClose' : 'tasks_searchOpen',
            ),
            isSelected: _searchOpen,
            icon: Icon(
              _searchOpen ? Icons.search_off_outlined : Icons.search_outlined,
            ),
            onPressed: _toggleSearch,
          ),
          IconButton(
            key: const Key('tasks.reload'),
            tooltip: context.tr('refresh'),
            icon: const Icon(Icons.refresh_outlined),
            onPressed: _refresh,
          ),
          const SizedBox(width: 4),
        ],
      ),
      // The header scrolls with the content, so large text never squeezes
      // the list (200% text at 360dp).
      body: RefreshIndicator(
        onRefresh: _refresh,
        child: switch (tasks) {
          AsyncData(:final value) when visible.isNotEmpty => _TaskList(
            state: value,
            items: visible,
            searching: searching,
            filter: _filter,
            header: header,
          ),
          _ => ListView(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.only(bottom: Gaps.screen),
            children: [
              ...header,
              switch (tasks) {
                AsyncData(:final value)
                    when searching && value.items.isNotEmpty =>
                  EmptyState(
                    title: context.tr('tasks_searchEmpty'),
                    action: StateAction(
                      label: context.tr('tasks_searchClear'),
                      onPressed: _search.clear,
                    ),
                  ),
                AsyncData() => EmptyState(
                  title: context.tr(
                    _filter == null ? 'tasks_empty' : 'tasks_emptyFiltered',
                  ),
                  hint: _filter == null ? context.tr('tasks_emptyHint') : null,
                  action: _filter == null
                      ? StateAction(
                          label: context.tr('refresh'),
                          icon: Icons.refresh_outlined,
                          onPressed: () => _refresh(),
                        )
                      : StateAction(
                          label: context.tr('tasks_showAll'),
                          onPressed: () => setState(() => _filter = null),
                        ),
                ),
                AsyncError(:final error) => ErrorView(
                  error: error,
                  onRetry: () => ref.invalidate(provider),
                ),
                _ => _Skeletons(label: context.tr('tasks_loading')),
              },
            ],
          ),
        },
      ),
    );
  }

  List<Widget> _header(
    BuildContext context,
    bool sample,
    DateTime? updatedAt, {
    required bool partial,
    required int? results,
  }) {
    final caption = Theme.of(context).textTheme.bodySmall
        ?.copyWith(color: FleetoraColors.mutedForeground);
    final query = _query.trim();
    return [
      if (sample)
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
          child: NoticeBox(
            message: context.tr('tasks_sample'),
            tone: StatusTone.warning,
          ),
        )
      else
        // Sharing on/off and its control, directly under the app bar.
        const SharingCard(compact: true),
      TaskFilterTabs(
        selected: _filter,
        onSelected: (filter) => setState(() => _filter = filter),
      ),
      if (_searchOpen)
        KeyedSubtree(
          key: _searchKey,
          child: _SearchField(controller: _search),
        )
      else if (query.isNotEmpty)
        Padding(
          padding: const EdgeInsetsDirectional.fromSTEB(12, 0, 16, 4),
          child: Align(
            alignment: AlignmentDirectional.centerStart,
            child: InputChip(
              key: const Key('tasks.search.chip'),
              label: Text(
                context.tr('tasks_searchChip').replaceAll('QUERY', query),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
              onPressed: _toggleSearch,
              onDeleted: _search.clear,
              deleteButtonTooltipMessage: context.tr('tasks_searchChipClear'),
              deleteIcon: const Icon(Icons.close_outlined, size: 18),
              backgroundColor: FleetoraColors.primarySubtle,
              side: const BorderSide(color: FleetoraColors.border),
              materialTapTargetSize: MaterialTapTargetSize.padded,
            ),
          ),
        ),
      if (_searchOpen && partial)
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 4),
          child: Text(
            context.tr('tasks_searchPartial'),
            key: const Key('tasks.search.partial'),
            style: caption,
          ),
        ),
      if (updatedAt != null || results != null)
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
                        key: const Key('tasks.updated'),
                        style: caption,
                      ),
              ),
              if (results != null) ...[
                const SizedBox(width: 8),
                Text(
                  context.tr('tasks_results').replaceAll('COUNT', '$results'),
                  key: const Key('tasks.results'),
                  style: caption,
                ),
              ],
            ],
          ),
        ),
    ];
  }
}

/// Search over the loaded tasks: tracking number, recipient, phone, address.
/// One line, 44dp, filled light background without a heavy outline.
class _SearchField extends StatelessWidget {
  const _SearchField({required this.controller});
  final TextEditingController controller;

  @override
  Widget build(BuildContext context) {
    const none = OutlineInputBorder(
      borderRadius: BorderRadius.all(Radius.circular(FleetoraRadius.control)),
      borderSide: BorderSide(color: FleetoraColors.border),
    );
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
      child: TextField(
        key: const Key('tasks.search'),
        controller: controller,
        autofocus: true,
        maxLines: 1,
        textInputAction: TextInputAction.search,
        decoration: InputDecoration(
          isDense: true,
          constraints: const BoxConstraints(minHeight: 44),
          contentPadding: const EdgeInsets.symmetric(vertical: 10),
          filled: true,
          fillColor: FleetoraColors.surface,
          border: none,
          enabledBorder: none,
          hintText: context.tr('tasks_searchHint'),
          // The field's accessible name; the hint shows what it covers.
          labelText: context.tr('tasks_searchLabel'),
          floatingLabelBehavior: FloatingLabelBehavior.never,
          prefixIcon: const Icon(Icons.search_outlined, size: 20),
          suffixIcon: controller.text.isEmpty
              ? null
              : IconButton(
                  key: const Key('tasks.search.clear'),
                  tooltip: context.tr('tasks_searchClear'),
                  icon: const Icon(Icons.clear_outlined, size: 20),
                  onPressed: controller.clear,
                ),
        ),
      ),
    );
  }
}

/// Three placeholder cards while the first page loads, announced once as
/// loading (polite live region). Static: nothing moves (reduced motion).
class _Skeletons extends StatelessWidget {
  const _Skeletons({required this.label});
  final String label;

  @override
  Widget build(BuildContext context) {
    Widget bar(double width, double height) => Container(
      width: width,
      height: height,
      decoration: BoxDecoration(
        color: FleetoraColors.primarySubtle,
        borderRadius: BorderRadius.circular(4),
      ),
    );
    return Semantics(
      key: const Key('tasks.skeletons'),
      liveRegion: true,
      label: label,
      excludeSemantics: true,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: Gaps.screen),
        child: Column(
          children: [
            for (var i = 0; i < 3; i++)
              Padding(
                padding: const EdgeInsets.only(bottom: Gaps.cards),
                child: Card(
                  child: Padding(
                    padding: const EdgeInsets.all(16),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [bar(96, 20), const Spacer(), bar(72, 12)],
                        ),
                        const SizedBox(height: 12),
                        bar(180, 16),
                        const SizedBox(height: 8),
                        bar(240, 12),
                        const SizedBox(height: 16),
                        bar(120, 24),
                      ],
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _TaskList extends ConsumerWidget {
  const _TaskList({
    required this.state,
    required this.items,
    required this.searching,
    required this.filter,
    required this.header,
  });
  final TasksListState state;

  /// The loaded tasks that match the search (all of them without one).
  final List<Task> items;

  /// While searching, no next page is fetched by scrolling: the search
  /// covers only what is loaded (OD-154), and pages are never pulled in to
  /// search or count.
  final bool searching;
  final TaskStatus? filter;

  /// Location strip, tabs, search and meta line, scrolled with the list.
  final List<Widget> header;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final controller = ref.read(tasksListProvider(filter).notifier);
    final footer = !searching && (state.loadMoreError != null || state.hasMore);
    final first = header.length;
    return ListView.builder(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.only(bottom: Gaps.screen),
      itemCount: first + items.length + (footer ? 1 : 0),
      itemBuilder: (context, position) {
        if (position < first) return header[position];
        final index = position - first;
        if (index < items.length) {
          final task = items[index];
          return Padding(
            padding: const EdgeInsets.fromLTRB(
              Gaps.screen,
              0,
              Gaps.screen,
              Gaps.cards,
            ),
            child: TaskCard(
              key: ValueKey('task.${task.parcelId}'),
              task: task,
              onOpen: () => context.push('/tasks/${task.parcelId}'),
            ),
          );
        }
        final error = state.loadMoreError;
        if (error != null) {
          return Padding(
            padding: const EdgeInsets.symmetric(horizontal: Gaps.screen),
            child: _FooterRetry(
              message: failureMessage(error, context.tr),
              onRetry: controller.retryMore,
            ),
          );
        }
        // The footer is built only when it scrolls into view: load then.
        if (!state.loadingMore) {
          WidgetsBinding.instance.addPostFrameCallback(
            (_) => controller.loadMore(),
          );
        }
        return LoadingState(
          key: const Key('tasks.footer.loading'),
          label: context.tr('tasks_loadingMore'),
        );
      },
    );
  }
}

/// OD-134 footer retry row: below the loaded tasks, never instead of them.
class _FooterRetry extends StatelessWidget {
  const _FooterRetry({required this.message, required this.onRetry});
  final String message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) => Column(
    key: const Key('tasks.footer.retry'),
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      NoticeBox(
        message: message,
        tone: StatusTone.danger,
        icon: Icons.error_outlined,
      ),
      const SizedBox(height: 8),
      FleetoraButton(
        label: context.tr('retry'),
        icon: Icons.refresh_outlined,
        onPressed: onRetry,
      ),
    ],
  );
}

/// One card for every task (OD-166), in four rows:
/// A. status badge (icon + text) and, for URGENT or HIGH, the priority badge;
///    the tracking number at the end (caption, LTR, middle ellipsis);
/// B. the recipient's name, one line;
/// C. the address (locality, area, street; landmark), at most two lines;
/// D. under a divider: the amount to collect or "No collection", then Call
///    and Open in maps (48dp) while the parcel is still the driver's.
/// The whole card opens the details.
class TaskCard extends ConsumerWidget {
  const TaskCard({super.key, required this.task, required this.onOpen});
  final Task task;
  final VoidCallback onOpen;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final text = theme.textTheme;
    final tracking = task.trackingNumber;
    final phone = task.recipientPhone;
    final address = taskAddressLine(task);
    final badges = Wrap(
      spacing: 8,
      runSpacing: 6,
      children: [
        NamedBadge(
          kind: BadgeKind.status,
          status: task.status,
          label: context.tr('status_${task.status}'),
        ),
        if (task.priority == 'URGENT' || task.priority == 'HIGH')
          NamedBadge(
            kind: BadgeKind.priority,
            status: task.priority,
            label: context.tr('priority_${task.priority}'),
          ),
      ],
    );
    final trackingText = tracking == null
        ? Text(
            '—',
            style: text.bodySmall?.copyWith(
              color: FleetoraColors.mutedForeground,
            ),
          )
        : TrackingNumberText(
            tracking,
            textKey: const Key('taskCard.tracking'),
            alignment: AlignmentDirectional.centerEnd,
          );
    return Card(
      margin: EdgeInsets.zero,
      clipBehavior: Clip.antiAlias,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // One TalkBack stop for the card's text: its name, tap and focus
          // in one node, announced as a button that opens the details.
          MergeSemantics(
            child: Semantics(
              button: true,
              child: InkWell(
                onTap: onOpen,
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(16, 16, 16, 12),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      // Badges at the start, the tracking number at the end;
                      // when they do not fit, the number takes its own line.
                      _BadgeRow(
                        badges: badges,
                        tracking: trackingText,
                        badgeLabels: [
                          context.tr('status_${task.status}'),
                          if (task.priority == 'URGENT' ||
                              task.priority == 'HIGH')
                            context.tr('priority_${task.priority}'),
                        ],
                        trackingLabel: tracking == null
                            ? '—'
                            : trackingNumberText(tracking),
                      ),
                      const SizedBox(height: 12),
                      Text(
                        task.recipientName ?? '—',
                        key: const Key('taskCard.name'),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: text.titleSmall?.copyWith(
                          color: FleetoraColors.navy,
                        ),
                      ),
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
                              address,
                              key: const Key('taskCard.address'),
                              maxLines: 2,
                              overflow: TextOverflow.ellipsis,
                              style: text.bodyMedium?.copyWith(
                                color: FleetoraColors.mutedForeground,
                              ),
                            ),
                          ),
                        ],
                      ),
                      if (task.scheduledAt != null) ...[
                        const SizedBox(height: 4),
                        Row(
                          children: [
                            const Icon(
                              Icons.schedule_outlined,
                              size: 16,
                              color: FleetoraColors.mutedForeground,
                            ),
                            const SizedBox(width: 4),
                            Expanded(
                              child: Text(
                                '${context.tr('tasks_scheduled')}: '
                                '${formatIsoDateTime(task.scheduledAt, context.localeName)}',
                                key: const Key('taskCard.scheduled'),
                                style: text.bodySmall?.copyWith(
                                  color: FleetoraColors.mutedForeground,
                                ),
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
          ),
          const Padding(
            padding: EdgeInsets.symmetric(horizontal: 16),
            child: Divider(
              height: 1,
              thickness: 1,
              color: FleetoraColors.border,
            ),
          ),
          // The rest of the card opens the details too; Call and Maps are
          // their own TalkBack stops.
          InkWell(
            onTap: onOpen,
            excludeFromSemantics: true,
            canRequestFocus: false,
            child: Padding(
              padding: const EdgeInsetsDirectional.fromSTEB(16, 4, 8, 4),
              child:
                  // The collection at the start, the quick actions at the end;
                  // with large text the actions take their own line.
                  Wrap(
                    alignment: WrapAlignment.spaceBetween,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    spacing: 8,
                    children: [
                      if (task.hasAmountToCollect)
                        _CodPill(task: task)
                      else
                        Text(
                          context.tr('tasks_noCod'),
                          key: const Key('taskCard.noCod'),
                          style: text.bodySmall?.copyWith(
                            color: FleetoraColors.mutedForeground,
                          ),
                        ),
                      Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          if (phone != null && canCallRecipient(task))
                            IconButton(
                              key: const Key('taskCard.call'),
                              tooltip: context.tr('details_callRecipient'),
                              color: FleetoraColors.navy,
                              icon: const Icon(Icons.call_outlined),
                              onPressed: () =>
                                  callRecipient(context, ref, phone),
                            ),
                          if (canNavigate(task))
                            IconButton(
                              key: const Key('taskCard.navigate'),
                              tooltip: context.tr('details_navigate'),
                              color: FleetoraColors.navy,
                              icon: const Icon(Icons.directions_outlined),
                              onPressed: () => openInMaps(context, ref, task),
                            ),
                        ],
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

/// Row A of the card: the badges at the start and the tracking number at the
/// end on one line when both fit at full size; otherwise the number moves to
/// its own line, still at the end, so every card reads the same way. Badges
/// are never shortened; a long FL- number loses its middle only.
class _BadgeRow extends StatelessWidget {
  const _BadgeRow({
    required this.badges,
    required this.tracking,
    required this.badgeLabels,
    required this.trackingLabel,
  });
  final Widget badges;
  final Widget tracking;
  final List<String> badgeLabels;
  final String trackingLabel;

  double _width(BuildContext context, String text, TextStyle? style) {
    final painter = TextPainter(
      text: TextSpan(text: text, style: style),
      textDirection: Directionality.of(context),
      textScaler: MediaQuery.textScalerOf(context),
      maxLines: 1,
    )..layout();
    final width = painter.width;
    painter.dispose();
    return width;
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final badgeStyle = text.labelMedium?.copyWith(fontSize: 12);
    return LayoutBuilder(
      builder: (context, constraints) {
        // A badge: 10 + 10 padding, a 14dp icon, 4 gap and its border.
        final badgesWidth = badgeLabels.fold<double>(
          8.0 * (badgeLabels.length - 1),
          (sum, label) => sum + _width(context, label, badgeStyle) + 40,
        );
        final trackingWidth = _width(context, trackingLabel, text.bodySmall);
        final oneLine =
            badgesWidth + 12 + trackingWidth <= constraints.maxWidth;
        if (oneLine) {
          return Row(
            children: [
              badges,
              const SizedBox(width: 12),
              Expanded(child: tracking),
            ],
          );
        }
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [badges, const SizedBox(height: 6), tracking],
        );
      },
    );
  }
}

/// "التحصيل 480 ₪" / "COD 480 ₪": a high-contrast semibold pill, formatted
/// from the server's decimal string (OD-123), only when there is an amount.
class _CodPill extends StatelessWidget {
  const _CodPill({required this.task});
  final Task task;

  @override
  Widget build(BuildContext context) {
    final style = Theme.of(context).textTheme.labelLarge?.copyWith(
      color: FleetoraColors.navy,
      fontFeatures: const [FontFeature.tabularFigures()],
    );
    return Container(
      key: const Key('taskCard.cod'),
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(
        color: FleetoraColors.primarySubtle,
        border: Border.all(color: FleetoraColors.primarySoft),
        borderRadius: BorderRadius.circular(999),
      ),
      // Breaks between words at large text sizes, never inside one.
      child: MergeSemantics(
        child: Wrap(
          crossAxisAlignment: WrapCrossAlignment.center,
          spacing: 6,
          children: [
            const Icon(
              Icons.payments_outlined,
              size: 16,
              color: FleetoraColors.navy,
            ),
            Text(context.tr('tasks_cod'), style: style),
            MoneyText(task.amountToCollect, task.currency, style: style),
          ],
        ),
      ),
    );
  }
}
