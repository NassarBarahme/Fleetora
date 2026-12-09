import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/localization/copy.dart';
import '../../core/session/driver_session.dart';
import 'data/task.dart';
import 'data/tasks_repository.dart';

/// OD-154: how many open tasks the driver has per status, from the server's
/// own `total` (DRIVER_API_V1 §3.2: one `pageSize=1` read per status). Never
/// a count of the items loaded on the phone. Reads only; a failure hides
/// the summary and the list shows its own state.
final taskSummaryProvider = FutureProvider.autoDispose<Map<TaskStatus, int>>((
  ref,
) async {
  // Rebuilt per driver, like the list: no other driver's numbers.
  final driverId = ref.watch(
    sessionProvider.select((session) => session.asData?.value?.id),
  );
  if (driverId == null) throw const ApiFailure(FailureKind.unauthorized);
  final repository = ref.read(tasksRepositoryProvider);
  final pages = await Future.wait([
    for (final status in TaskStatus.values)
      repository.listTasks(status: status, page: 1, pageSize: 1),
  ]);
  return {
    for (final (index, status) in TaskStatus.values.indexed)
      status: pages[index].total,
  };
}, retry: (_, _) => null);

/// Compact card at the top of Tasks: one status badge and its count per open
/// status. Shown only once the server totals are in.
class TaskSummaryCard extends ConsumerWidget {
  const TaskSummaryCard({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final counts = ref.watch(taskSummaryProvider).value;
    if (counts == null) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
      child: Card(
        key: const Key('tasks.summary'),
        margin: EdgeInsets.zero,
        // One compact row; the title is the accessible name of the group.
        child: Semantics(
          container: true,
          label: context.tr('tasks_summaryTitle'),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
            child: Wrap(
              spacing: 16,
              runSpacing: 8,
              children: [
                for (final status in TaskStatus.values)
                  _Count(
                    key: Key('tasks.summary.${status.wire}'),
                    status: status,
                    count: counts[status] ?? 0,
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _Count extends StatelessWidget {
  const _Count({super.key, required this.status, required this.count});
  final TaskStatus status;
  final int count;

  @override
  Widget build(BuildContext context) {
    final label = context.tr('status_${status.wire}');
    return Semantics(
      label: '$label: $count',
      excludeSemantics: true,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Flexible(
            child: StatusBadge(status: status.wire, label: label),
          ),
          const SizedBox(width: 8),
          Text(
            '$count',
            key: const Key('tasks.summary.count'),
            textDirection: TextDirection.ltr,
            style: Theme.of(context).textTheme.titleSmall?.copyWith(
              color: FleetoraColors.navy,
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
          ),
        ],
      ),
    );
  }
}
