import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/localization/copy.dart';
import '../../core/session/driver_session.dart';
import 'data/task.dart';
import 'data/tasks_repository.dart';

/// OD-154: how many open tasks the driver has, from the server's own `total`
/// (DRIVER_API_V1 §3.2: one `pageSize=1` read per status, and one without a
/// status for "All", OD-166). Never a count of the items loaded on the phone
/// and never a sum made here. Reads only; a failure hides the counts and the
/// list shows its own state.
final taskSummaryProvider = FutureProvider.autoDispose<Map<TaskStatus?, int>>((
  ref,
) async {
  // Rebuilt per driver, like the list: no other driver's numbers.
  final driverId = ref.watch(
    sessionProvider.select((session) => session.asData?.value?.id),
  );
  if (driverId == null) throw const ApiFailure(FailureKind.unauthorized);
  final repository = ref.read(tasksRepositoryProvider);
  final filters = <TaskStatus?>[null, ...TaskStatus.values];
  final pages = await Future.wait([
    for (final status in filters)
      repository.listTasks(status: status, page: 1, pageSize: 1),
  ]);
  return {
    for (final (index, status) in filters.indexed) status: pages[index].total,
  };
}, retry: (_, _) => null);

/// One control for the status filter and the open-task counts (OD-166): a
/// horizontally scrollable row of tabs, "All" first, each with its server
/// count inside. The selected tab is a navy pill with white text; the others
/// are plain text with a muted count. 48dp tall; never wraps.
class TaskFilterTabs extends ConsumerWidget {
  const TaskFilterTabs({
    super.key,
    required this.selected,
    required this.onSelected,
  });
  final TaskStatus? selected;
  final ValueChanged<TaskStatus?> onSelected;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final counts = ref.watch(taskSummaryProvider).value;
    final options = <(String, TaskStatus?)>[
      ('ALL', null),
      for (final status in TaskStatus.values) (status.wire, status),
    ];
    return Semantics(
      container: true,
      label: context.tr('tasks_filterLabel'),
      child: SingleChildScrollView(
        key: const Key('tasks.filters'),
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
        child: Row(
          children: [
            for (final (key, status) in options)
              _Tab(
                tabKey: Key('tasks.filter.$key'),
                countKey: Key('tasks.summary.$key'),
                label: context.tr('tab_$key'),
                count: counts?[status],
                selected: selected == status,
                onTap: () => onSelected(status),
              ),
          ],
        ),
      ),
    );
  }
}

class _Tab extends StatelessWidget {
  const _Tab({
    required this.tabKey,
    required this.countKey,
    required this.label,
    required this.count,
    required this.selected,
    required this.onTap,
  });
  final Key tabKey;
  final Key countKey;
  final String label;
  final int? count;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final foreground = selected ? FleetoraColors.surface : FleetoraColors.navy;
    final count = this.count;
    return Semantics(
      button: true,
      selected: selected,
      inMutuallyExclusiveGroup: true,
      label: count == null ? label : '$label: $count',
      // One node for TalkBack, with the tab's own tap action.
      onTap: onTap,
      excludeSemantics: true,
      child: InkWell(
        key: tabKey,
        onTap: onTap,
        borderRadius: BorderRadius.circular(999),
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 48, minWidth: 48),
          child: Center(
            widthFactor: 1,
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
              decoration: BoxDecoration(
                color: selected ? FleetoraColors.navy : null,
                borderRadius: BorderRadius.circular(999),
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    label,
                    maxLines: 1,
                    style: text.labelLarge?.copyWith(color: foreground),
                  ),
                  if (count != null) ...[
                    const SizedBox(width: 6),
                    Text(
                      '$count',
                      key: countKey,
                      textDirection: TextDirection.ltr,
                      style: text.labelLarge?.copyWith(
                        fontWeight: FontWeight.w400,
                        color: selected
                            ? FleetoraColors.navyMuted
                            : FleetoraColors.mutedForeground,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
