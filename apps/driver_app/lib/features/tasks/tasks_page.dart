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
            tooltip: context.tr('retry'),
            icon: const Icon(Icons.refresh),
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
              AsyncData(:final value) when value.items.isEmpty => Center(
                child: Text(context.tr('tasks_empty')),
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
              _ => const Center(child: CircularProgressIndicator()),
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
            Row(
              children: [
                Expanded(
                  child: tracking == null
                      ? const Text('—')
                      : Text(
                          trackingNumberText(tracking),
                          textDirection: TextDirection.ltr,
                          style: theme.textTheme.titleMedium,
                        ),
                ),
                if (task.priority != 'NORMAL') ...[
                  _Chip(
                    label: context.tr('priority_${task.priority}'),
                    tone: statusTone(task.priority),
                  ),
                  const SizedBox(width: 8),
                ],
                _Chip(
                  label: context.tr('status_${task.status}'),
                  tone: statusTone(task.status),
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
              Row(
                children: [
                  Text('${context.tr('tasks_toCollect')}: ', style: muted),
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

class _Chip extends StatelessWidget {
  const _Chip({required this.label, required this.tone});
  final String label;
  final StatusTone tone;

  @override
  Widget build(BuildContext context) {
    final colors = FleetoraColors.toneColors(tone);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
      decoration: BoxDecoration(
        color: colors.background,
        border: Border.all(color: colors.border),
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(
        label,
        style: TextStyle(color: colors.foreground, fontSize: 12),
      ),
    );
  }
}
