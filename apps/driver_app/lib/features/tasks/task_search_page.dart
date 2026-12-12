import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../app/localization/copy.dart';
import '../../core/widgets/feedback.dart';
import '../../core/widgets/surfaces.dart';
import '../search/search_scaffold.dart';
import 'data/task.dart';
import 'tasks_list_controller.dart';
import 'tasks_page.dart' show PagedTaskRows;

/// Tasks search (owner redesign task, OD-176 server search `q`): the
/// results are the server's matches among the driver's open tasks, paged
/// like the list (OD-134), in the server's order (OD-136). A result opens
/// its details above this screen, so back returns to the same search.
class TaskSearchPage extends StatelessWidget {
  const TaskSearchPage({super.key});

  @override
  Widget build(BuildContext context) => SearchScaffold(
    hint: context.tr('tasks_searchHint'),
    results: (query) => _Results(query: query),
  );
}

class _Results extends ConsumerWidget {
  const _Results({required this.query});
  final String query;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final key = TasksQuery(search: query);
    final results = ref.watch(tasksListProvider(key));
    return switch (results) {
      AsyncData(:final value) when !results.isLoading =>
        value.items.isEmpty
            ? ListView(
                keyboardDismissBehavior:
                    ScrollViewKeyboardDismissBehavior.onDrag,
                children: [
                  EmptyState(
                    key: const Key('search.empty'),
                    title: noResultsFor(context, query),
                  ),
                ],
              )
            : PagedTaskRows(
                key: const Key('search.results'),
                state: value,
                query: key,
                onOpen: (Task task) =>
                    context.push('/tasks/search/${task.parcelId}'),
              ),
      AsyncError(:final error) when !results.isLoading => ListView(
        keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
        children: [
          ErrorView(
            error: error,
            onRetry: () => ref.invalidate(tasksListProvider(key)),
          ),
        ],
      ),
      _ => ListView(
        keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
        padding: const EdgeInsets.all(16),
        children: [
          RowSkeletons(
            key: const Key('tasks.skeletons'),
            label: context.tr('tasks_loading'),
          ),
        ],
      ),
    };
  }
}
