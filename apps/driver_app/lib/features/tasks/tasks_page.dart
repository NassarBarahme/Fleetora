import 'dart:async';

import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../app/localization/copy.dart';
import '../../core/clock.dart';
import '../../core/errors/failure_message.dart';
import '../../core/networking/resilience.dart';
import '../../core/widgets/feedback.dart';
import '../../core/widgets/layout.dart';
import '../../core/widgets/list_parts.dart';
import '../../core/widgets/offline_strip.dart';
import '../../core/widgets/surfaces.dart';
import '../custody/pending_custody.dart';
import 'data/task.dart';
import 'data/tasks_repository.dart';
import 'task_row.dart';
import 'task_summary.dart';
import 'tasks_list_controller.dart';

export '../search/search_scaffold.dart' show searchDebounce;

/// Tasks tab (owner redesign task), top to bottom: a light header with the
/// title and Search at the end (Search opens its own screen); one
/// horizontally scrollable segmented control that is both the status filter
/// and the server counts (OD-154, OD-166); the "آخر تحديث" line only when the
/// list is older than two minutes or the phone is offline; then the tasks as
/// rows in one grouped surface. The server's order (OD-136, never
/// re-sorted), pages of 25 with a footer loader or retry row (OD-134), pull
/// to refresh and the foreground refresh (OD-151) are unchanged.
class TasksPage extends ConsumerStatefulWidget {
  const TasksPage({super.key});
  @override
  ConsumerState<TasksPage> createState() => _TasksPageState();
}

/// OD-151: back in the foreground, a list older than this reloads page 1.
const foregroundRefreshAge = Duration(seconds: 60);

/// The "آخر تحديث" line shows once the list is older than this.
const staleListAge = Duration(minutes: 2);

class _TasksPageState extends ConsumerState<TasksPage> {
  TaskStatus? _filter;
  late final AppLifecycleListener _lifecycle;

  TasksQuery get _key => TasksQuery(status: _filter);

  @override
  void initState() {
    super.initState();
    _lifecycle = AppLifecycleListener(
      onResume: () => _report(() async {
        final reloaded = await ref
            .read(tasksListProvider(_key).notifier)
            .refreshIfStale(foregroundRefreshAge);
        if (reloaded) {
          ref
            ..invalidate(taskSummaryProvider)
            ..invalidate(pendingCustodyProvider);
        }
      }()),
    );
  }

  @override
  void dispose() {
    _lifecycle.dispose();
    super.dispose();
  }

  /// Pull to refresh: page 1 and the tab counts again (reads only).
  Future<void> _refresh() {
    ref
      ..invalidate(taskSummaryProvider)
      ..invalidate(pendingCustodyProvider);
    return _report(ref.read(tasksListProvider(_key).notifier).refresh());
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
    final provider = tasksListProvider(_key);
    final tasks = ref.watch(provider);
    final sample = ref.watch(tasksSourceProvider) == TasksSource.mock;
    final offline = ref.watch(connectivityProvider) == SyncStatus.offline;
    // A new filter shows skeletons, never the previous results.
    final loaded = tasks.isLoading ? null : tasks.value;
    final updatedAt = loaded?.updatedAt;
    final stale =
        updatedAt != null &&
        (offline ||
            ref.read(clockProvider)().difference(updatedAt) > staleListAge);
    final header = <Widget>[
      if (sample)
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
          child: NoticeBox(
            message: context.tr('tasks_sample'),
            tone: StatusTone.warning,
          ),
        ),
      TaskFilterTabs(
        selected: _filter,
        onSelected: (filter) => setState(() => _filter = filter),
      ),
      if (stale)
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 8),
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
    final visible = loaded?.items ?? const <Task>[];
    return Scaffold(
      appBar: LightAppBar(
        title: context.tr('tasks_title'),
        actions: [
          IconButton(
            key: const Key('tasks.searchToggle'),
            tooltip: context.tr('tasks_searchOpen'),
            icon: const Icon(Icons.search_outlined),
            onPressed: () => context.push('/tasks/search'),
          ),
        ],
      ),
      body: Column(
        children: [
          const OfflineStrip(),
          Expanded(
            child: RefreshIndicator(
              onRefresh: _refresh,
              child: switch (tasks) {
                AsyncData(:final value)
                    when !tasks.isLoading && visible.isNotEmpty =>
                  PagedTaskRows(
                    state: value,
                    query: _key,
                    header: header,
                    onOpen: (task) => context.push('/tasks/${task.parcelId}'),
                  ),
                _ => ListView(
                  physics: const AlwaysScrollableScrollPhysics(),
                  padding: const EdgeInsets.only(bottom: Gaps.screen),
                  children: [
                    ...header,
                    Padding(
                      padding: const EdgeInsets.symmetric(
                        horizontal: Gaps.screen,
                      ),
                      child: switch (tasks) {
                        _ when tasks.isLoading => RowSkeletons(
                          key: const Key('tasks.skeletons'),
                          label: context.tr('tasks_loading'),
                        ),
                        AsyncData() => EmptyState(
                          title: context.tr(
                            _filter == null
                                ? 'tasks_empty'
                                : 'tasks_emptyFiltered',
                          ),
                          hint: _filter == null
                              ? context.tr('tasks_emptyHint')
                              : null,
                          action: _filter == null
                              ? StateAction(
                                  label: context.tr('refresh'),
                                  icon: Icons.refresh_outlined,
                                  onPressed: () => _refresh(),
                                )
                              : StateAction(
                                  label: context.tr('tasks_showAll'),
                                  onPressed: () =>
                                      setState(() => _filter = null),
                                ),
                        ),
                        AsyncError(:final error) => ErrorView(
                          error: error,
                          onRetry: () => ref.invalidate(provider),
                        ),
                        _ => RowSkeletons(
                          key: const Key('tasks.skeletons'),
                          label: context.tr('tasks_loading'),
                        ),
                      },
                    ),
                  ],
                ),
              },
            ),
          ),
        ],
      ),
    );
  }
}

/// The loaded tasks of one [TasksQuery] as rows of one grouped surface,
/// after [header], with the next page loaded when the footer scrolls into
/// view (OD-134) and a footer retry row on failure. Dragging hides the
/// keyboard (search).
class PagedTaskRows extends ConsumerWidget {
  const PagedTaskRows({
    super.key,
    required this.state,
    required this.query,
    required this.onOpen,
    this.header = const [],
  });
  final TasksListState state;

  /// The filter and server search this list is for; the next page of a
  /// search is the server's next page of matches (OD-134, OD-176).
  final TasksQuery query;
  final void Function(Task task) onOpen;

  /// Scrolled with the list.
  final List<Widget> header;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final controller = ref.read(tasksListProvider(query).notifier);
    final items = state.items;
    final footer = state.loadMoreError != null || state.hasMore;
    final first = header.length;
    return ListView.builder(
      physics: const AlwaysScrollableScrollPhysics(),
      keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
      padding: EdgeInsets.only(top: first == 0 ? 16 : 0, bottom: Gaps.screen),
      itemCount: first + items.length + (footer ? 1 : 0),
      itemBuilder: (context, position) {
        if (position < first) return header[position];
        final index = position - first;
        if (index < items.length) {
          final task = items[index];
          return Padding(
            padding: const EdgeInsets.symmetric(horizontal: Gaps.screen),
            child: GroupedRowFrame(
              first: index == 0,
              last: index == items.length - 1,
              child: TaskRow(
                task: task,
                detailed: true,
                onOpen: () => onOpen(task),
              ),
            ),
          );
        }
        final error = state.loadMoreError;
        if (error != null) {
          return Padding(
            padding: const EdgeInsets.symmetric(horizontal: Gaps.screen),
            child: FooterRetry(
              key: const Key('tasks.footer.retry'),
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
