import 'dart:async';

import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/localization/copy.dart';
import '../../core/session/driver_session.dart';
import '../../core/widgets/feedback.dart';
import 'data/task.dart';
import 'data/tasks_repository.dart';

Duration? _retryTasksRead(int retryCount, Object error) {
  if (error is ApiFailure &&
      error.kind != FailureKind.network &&
      error.kind != FailureKind.server) {
    return null;
  }
  return ProviderContainer.defaultRetry(retryCount, error);
}

/// The signed-in driver's tasks. Rebuilt per driver, so another driver's
/// tasks never show after a session change.
final assignedTasksProvider = FutureProvider.autoDispose<TaskPage>((ref) async {
  final driverId = ref.watch(
    sessionProvider.select((session) => session.asData?.value?.id),
  );
  if (driverId == null) throw const ApiFailure(FailureKind.unauthorized);
  try {
    return await ref.watch(tasksRepositoryProvider).listTasks();
  } on ApiFailure catch (failure) {
    // OD-118: reload the identity so the app shows the offboarded state.
    if (failure.code == 'DRIVER_OFFBOARDED') {
      unawaited(ref.read(sessionProvider.notifier).refreshIdentity());
    }
    rethrow;
  }
}, retry: _retryTasksRead);

/// Placeholder Tasks tab: a read-only list until the task screens are built.
class TasksPage extends ConsumerWidget {
  const TasksPage({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tasks = ref.watch(assignedTasksProvider);
    final sample = ref.watch(tasksSourceProvider) == TasksSource.mock;
    return Scaffold(
      appBar: AppBar(
        title: Text(context.tr('tasks_title')),
        actions: [
          IconButton(
            key: const Key('tasks.reload'),
            tooltip: context.tr('refresh'),
            icon: const Icon(Icons.refresh_outlined),
            onPressed: () => ref.invalidate(assignedTasksProvider),
          ),
        ],
      ),
      body: Column(
        children: [
          if (sample)
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
              child: NoticeBox(
                message: context.tr('tasks_sample'),
                tone: StatusTone.warning,
              ),
            ),
          Expanded(
            child: switch (tasks) {
              // The header keeps the page's single Refresh, so Empty has no
              // action of its own.
              AsyncData(:final value) when value.items.isEmpty => Center(
                child: EmptyState(title: context.tr('tasks_empty')),
              ),
              AsyncData(:final value) => RefreshIndicator(
                onRefresh: () => ref.refresh(assignedTasksProvider.future),
                child: ListView.separated(
                  padding: const EdgeInsets.all(16),
                  itemCount: value.items.length,
                  separatorBuilder: (_, _) => const SizedBox(height: 12),
                  itemBuilder: (context, index) =>
                      TaskCard(task: value.items[index]),
                ),
              ),
              AsyncError(:final error) => ErrorView(
                error: error,
                onRetry: () => ref.invalidate(assignedTasksProvider),
              ),
              _ => Center(
                child: LoadingState(label: context.tr('tasks_loading')),
              ),
            },
          ),
        ],
      ),
    );
  }
}

class TaskCard extends StatelessWidget {
  const TaskCard({super.key, required this.task});
  final Task task;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final muted = theme.textTheme.bodyMedium?.copyWith(
      color: FleetoraColors.mutedForeground,
    );
    final tracking = task.trackingNumber;
    return Card(
      margin: EdgeInsets.zero,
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
                if (task.priority != 'NORMAL')
                  StatusBadge(
                    status: task.priority,
                    label: context.tr('priority_${task.priority}'),
                  ),
              ],
            ),
            const SizedBox(height: 8),
            if (task.recipientName != null) Text(task.recipientName!),
            if (task.recipientPhone != null)
              Align(
                alignment: AlignmentDirectional.centerStart,
                child: PhoneText(task.recipientPhone),
              ),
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
    );
  }
}
