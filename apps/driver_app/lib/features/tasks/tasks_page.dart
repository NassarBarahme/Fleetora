import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../app/localization/copy.dart';
import '../../core/errors/failure_message.dart';
import '../../core/widgets/a11y.dart';
import '../../core/widgets/feedback.dart';
import '../location/sharing_card.dart';
import 'data/task.dart';
import 'data/tasks_repository.dart';
import 'task_search.dart';
import 'task_summary.dart';
import 'tasks_list_controller.dart';
import 'tracking_number_text.dart';

/// Tasks tab (DESIGN_SYSTEM_MOBILE.md §8.1): a status filter, the server's
/// order (OD-136, never re-sorted), infinite scroll with a footer loader or
/// retry row (OD-134), pull-to-refresh and one Refresh in the app bar.
/// OD-154: the open-task summary (server totals) and a search over the
/// loaded tasks (the API has no search parameter).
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
    final header = _header(context, sample, updatedAt, partial: partial);
    return Scaffold(
      appBar: AppBar(
        title: Text(context.tr('tasks_title')),
        actions: [
          IconButton(
            key: const Key('tasks.reload'),
            tooltip: context.tr('refresh'),
            icon: const Icon(Icons.refresh_outlined),
            onPressed: _refresh,
          ),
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
                  // Unfiltered, the app bar Refresh is the page's one action.
                  action: _filter == null
                      ? null
                      : StateAction(
                          label: context.tr('tasks_showAll'),
                          onPressed: () => setState(() => _filter = null),
                        ),
                ),
                AsyncError(:final error) => ErrorView(
                  error: error,
                  onRetry: () => ref.invalidate(provider),
                ),
                _ => LoadingState(label: context.tr('tasks_loading')),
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
  }) => [
    if (sample)
      Padding(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
        child: NoticeBox(
          message: context.tr('tasks_sample'),
          tone: StatusTone.warning,
        ),
      ),
    // Sharing on/off and its control, reachable from the Tasks tab.
    if (!sample) const SharingCard(compact: true),
    const TaskSummaryCard(),
    _FilterBar(
      selected: _filter,
      onSelected: (filter) => setState(() => _filter = filter),
    ),
    KeyedSubtree(
      key: _searchKey,
      child: _SearchField(controller: _search),
    ),
    if (partial)
      Padding(
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
        child: Text(
          context.tr('tasks_searchPartial'),
          key: const Key('tasks.search.partial'),
          style: Theme.of(context).textTheme.bodySmall
              ?.copyWith(color: FleetoraColors.mutedForeground),
        ),
      ),
    if (updatedAt != null)
      Padding(
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
        child: Text(
          context
              .tr('tasks_updated')
              .replaceAll('TIME', formatTime(updatedAt, context.localeName)),
          key: const Key('tasks.updated'),
          style: Theme.of(context).textTheme.bodySmall
              ?.copyWith(color: FleetoraColors.mutedForeground),
        ),
      ),
  ];
}

/// Search over the loaded tasks: tracking number, recipient, phone, address.
class _SearchField extends StatelessWidget {
  const _SearchField({required this.controller});
  final TextEditingController controller;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
    child: TextField(
      key: const Key('tasks.search'),
      controller: controller,
      textInputAction: TextInputAction.search,
      decoration: InputDecoration(
        labelText: context.tr('tasks_searchLabel'),
        hintText: context.tr('tasks_searchHint'),
        prefixIcon: const Icon(Icons.search_outlined),
        suffixIcon: controller.text.isEmpty
            ? null
            : IconButton(
                key: const Key('tasks.search.clear'),
                tooltip: context.tr('tasks_searchClear'),
                icon: const Icon(Icons.clear_outlined),
                onPressed: controller.clear,
              ),
      ),
    ),
  );
}

class _FilterBar extends StatelessWidget {
  const _FilterBar({required this.selected, required this.onSelected});
  final TaskStatus? selected;
  final ValueChanged<TaskStatus?> onSelected;

  @override
  Widget build(BuildContext context) {
    final options = <(String, TaskStatus?, String)>[
      ('ALL', null, context.tr('tasks_filter_ALL')),
      for (final status in TaskStatus.values)
        (status.wire, status, context.tr('status_${status.wire}')),
    ];
    return Semantics(
      container: true,
      label: context.tr('tasks_filterLabel'),
      // One row that scrolls sideways; it never wraps (OD-153).
      child: SingleChildScrollView(
        key: const Key('tasks.filters'),
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.fromLTRB(16, 8, 16, 4),
        child: Row(
          children: [
            for (final (index, (key, status, label)) in options.indexed) ...[
              if (index > 0) const SizedBox(width: 8),
              _FilterChip(
                chipKey: Key('tasks.filter.$key'),
                label: label,
                selected: selected == status,
                onSelected: () => onSelected(status),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

/// Selected: navy with white text and a check mark, so the choice never
/// depends on color alone. Unselected: surface with a border.
class _FilterChip extends StatelessWidget {
  const _FilterChip({
    required this.chipKey,
    required this.label,
    required this.selected,
    required this.onSelected,
  });
  final Key chipKey;
  final String label;
  final bool selected;
  final VoidCallback onSelected;

  @override
  Widget build(BuildContext context) => ChoiceChip(
    key: chipKey,
    label: Text(label),
    selected: selected,
    showCheckmark: true,
    checkmarkColor: FleetoraColors.surface,
    selectedColor: FleetoraColors.navy,
    backgroundColor: FleetoraColors.surface,
    side: BorderSide(
      color: selected ? FleetoraColors.navy : FleetoraColors.borderStrong,
    ),
    labelStyle: Theme.of(context).textTheme.labelLarge?.copyWith(
      color: selected ? FleetoraColors.surface : FleetoraColors.navy,
    ),
    materialTapTargetSize: MaterialTapTargetSize.padded,
    onSelected: (_) => onSelected(),
  );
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

  /// Banner, filters and last-updated line, scrolled with the list.
  final List<Widget> header;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final controller = ref.read(tasksListProvider(filter).notifier);
    final footer = !searching && (state.loadMoreError != null || state.hasMore);
    final first = header.length;
    return ListView.builder(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.only(bottom: 16),
      itemCount: first + items.length + (footer ? 1 : 0),
      itemBuilder: (context, position) {
        if (position < first) return header[position];
        final index = position - first;
        if (index < items.length) {
          final task = items[index];
          return Padding(
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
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
            padding: const EdgeInsets.symmetric(horizontal: 16),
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

/// One task in the list, in the order a driver reads it (OD-153): recipient,
/// destination, status (and priority), the amount to collect, the schedule,
/// then the tracking number as a tertiary line. The whole card opens the
/// details.
class TaskCard extends StatelessWidget {
  const TaskCard({super.key, required this.task, required this.onOpen});
  final Task task;
  final VoidCallback onOpen;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final muted = theme.textTheme.bodyMedium?.copyWith(
      color: FleetoraColors.mutedForeground,
    );
    final tracking = task.trackingNumber;
    // One TalkBack stop per card, announced as a button that opens it.
    return Card(
      margin: EdgeInsets.zero,
      clipBehavior: Clip.antiAlias,
      child: Semantics(
        button: true,
        child: InkWell(
          onTap: onOpen,
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (task.recipientName != null)
                  Text(
                    task.recipientName!,
                    style: theme.textTheme.titleSmall?.copyWith(
                      color: FleetoraColors.navy,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                const SizedBox(height: 4),
                Text(task.destination, style: muted),
                const SizedBox(height: 12),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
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
                ),
                if (task.hasAmountToCollect) ...[
                  const SizedBox(height: 8),
                  _CodLine(task: task),
                ],
                if (task.scheduledAt != null) ...[
                  const SizedBox(height: 8),
                  Text(
                    '${context.tr('tasks_scheduled')}: '
                    '${formatIsoDateTime(task.scheduledAt, context.localeName)}',
                    style: muted,
                  ),
                ],
                const SizedBox(height: 12),
                if (tracking == null)
                  Text('—', style: muted)
                else
                  TrackingNumberText(
                    tracking,
                    textKey: const Key('taskCard.tracking'),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// "التحصيل: 480 ₪" / "COD: 480 ₪" in high contrast, formatted from the
/// server's decimal string (OD-123), shown only when there is an amount.
class _CodLine extends StatelessWidget {
  const _CodLine({required this.task});
  final Task task;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return Wrap(
      key: const Key('taskCard.cod'),
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        const Padding(
          padding: EdgeInsetsDirectional.only(end: 6),
          child: Icon(
            Icons.payments_outlined,
            size: 20,
            color: FleetoraColors.navy,
          ),
        ),
        Text(
          '${context.tr('tasks_cod')}: ',
          style: text.bodyMedium?.copyWith(
            color: FleetoraColors.navy,
            fontWeight: FontWeight.w500,
          ),
        ),
        MoneyText(
          task.amountToCollect,
          task.currency,
          style: text.titleSmall?.copyWith(
            color: FleetoraColors.navy,
            fontWeight: FontWeight.w700,
            fontFeatures: const [FontFeature.tabularFigures()],
          ),
        ),
      ],
    );
  }
}
