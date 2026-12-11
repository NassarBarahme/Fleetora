import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../app/localization/copy.dart';
import '../../core/session/driver_session.dart';
import '../tasks/data/tasks_repository.dart';
import 'pending_custody.dart';

/// OD-233: the calm entry to Receive parcels on Tasks, under the location
/// strip: an inventory icon, "N طرود بانتظار استلامك" and a chevron, one
/// 48dp button. Shown only when the server lists parcels waiting for this
/// driver's receipt; while loading, when the list is empty, when the read
/// fails, for a suspended driver (read-only, OD-118) and with sample data
/// (like the location strip) there is nothing here, never an error strip.
class ReceiveStrip extends ConsumerWidget {
  const ReceiveStrip({super.key});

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
    final tone = FleetoraColors.toneColors(StatusTone.info);
    final label = total == 1
        ? context.tr('custody_stripOne')
        : context.tr('custody_stripMany').replaceAll('COUNT', '$total');
    // One button stop, read as its text (like the Profile rows).
    return Semantics(
      button: true,
      child: Material(
        color: tone.background,
        child: InkWell(
          key: const Key('custody.strip'),
          onTap: () => context.push('/tasks/receive'),
          child: Container(
            constraints: const BoxConstraints(minHeight: 48),
            padding: const EdgeInsetsDirectional.fromSTEB(16, 8, 8, 8),
            decoration: BoxDecoration(
              border: Border(bottom: BorderSide(color: tone.border)),
            ),
            child: Row(
              children: [
                ExcludeSemantics(
                  child: Icon(
                    Icons.inventory_2_outlined,
                    size: 20,
                    color: tone.foreground,
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    label,
                    key: const Key('custody.strip.label'),
                    style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                      color: tone.foreground,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
                // Mirrors itself in RTL: points to the end.
                ExcludeSemantics(
                  child: Icon(
                    Icons.chevron_right_outlined,
                    color: tone.foreground,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
