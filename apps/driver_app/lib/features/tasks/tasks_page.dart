import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../app/localization/copy.dart';
import '../../core/errors/failure_message.dart';
import '../../core/widgets/feedback.dart';
import '../location/sharing_card.dart';
import 'data/task.dart';
import 'data/tasks_repository.dart';
import 'tasks_list_controller.dart';

/// Tasks tab (DESIGN_SYSTEM_MOBILE.md §8.1): a status filter, the server's
/// order (OD-136, never re-sorted), infinite scroll with a footer loader or
/// retry row (OD-134), pull-to-refresh and one Refresh in the app bar.
class TasksPage extends ConsumerStatefulWidget {
  const TasksPage({super.key});
  @override
  ConsumerState<TasksPage> createState() => _TasksPageState();
}

class _TasksPageState extends ConsumerState<TasksPage> {
  TaskStatus? _filter;

  Future<void> _refresh() async {
    try {
      await ref.read(tasksListProvider(_filter).notifier).refresh();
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
          AsyncData(:final value) when value.items.isNotEmpty => _TaskList(
            state: value,
            filter: _filter,
            header: _header(context, sample, updatedAt),
          ),
          _ => ListView(
            physics: const AlwaysScrollableScrollPhysics(),
            children: [
              ..._header(context, sample, updatedAt),
              switch (tasks) {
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
    DateTime? updatedAt,
  ) => [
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
    _FilterBar(
      selected: _filter,
      onSelected: (filter) => setState(() => _filter = filter),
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
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 8, 16, 4),
        child: Wrap(
          spacing: 8,
          runSpacing: 0,
          children: [
            for (final (key, status, label) in options)
              ChoiceChip(
                key: Key('tasks.filter.$key'),
                label: Text(label),
                selected: selected == status,
                showCheckmark: false,
                materialTapTargetSize: MaterialTapTargetSize.padded,
                onSelected: (_) => onSelected(status),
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
    required this.filter,
    required this.header,
  });
  final TasksListState state;
  final TaskStatus? filter;

  /// Banner, filters and last-updated line, scrolled with the list.
  final List<Widget> header;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final controller = ref.read(tasksListProvider(filter).notifier);
    final footer = state.loadMoreError != null || state.hasMore;
    final first = header.length;
    return ListView.builder(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.only(bottom: 16),
      itemCount: first + state.items.length + (footer ? 1 : 0),
      itemBuilder: (context, position) {
        if (position < first) return header[position];
        final index = position - first;
        if (index < state.items.length) {
          final task = state.items[index];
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

/// One task in the list: status and priority, recipient, destination and
/// the amount to collect. The whole card opens the details.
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
    return Card(
      margin: EdgeInsets.zero,
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onOpen,
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (tracking == null)
                const Text('—')
              else
                Semantics(
                  label:
                      '${context.tr('tasks_tracking')} '
                      '${trackingNumberText(tracking)}',
                  excludeSemantics: true,
                  child: Text(
                    trackingNumberText(tracking),
                    textDirection: TextDirection.ltr,
                    style: theme.textTheme.titleSmall,
                  ),
                ),
              const SizedBox(height: 8),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  StatusBadge(
                    status: task.status,
                    label: context.tr('status_${task.status}'),
                  ),
                  if (task.priority == 'URGENT' || task.priority == 'HIGH')
                    StatusBadge(
                      status: task.priority,
                      label: context.tr('priority_${task.priority}'),
                    ),
                ],
              ),
              const SizedBox(height: 8),
              if (task.recipientName != null) Text(task.recipientName!),
              Text(task.destination, style: muted),
              if (task.hasAmountToCollect || task.scheduledAt != null)
                const SizedBox(height: 8),
              if (task.hasAmountToCollect)
                Wrap(
                  children: [
                    Text('${context.tr('tasks_cod')}: ', style: muted),
                    MoneyText(task.amountToCollect, task.currency),
                  ],
                ),
              if (task.scheduledAt != null)
                Text(
                  '${context.tr('tasks_scheduled')}: '
                  '${formatIsoDateTime(task.scheduledAt, context.localeName)}',
                  style: muted,
                ),
            ],
          ),
        ),
      ),
    );
  }
}
