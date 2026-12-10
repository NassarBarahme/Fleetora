import 'dart:async';

import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../core/networking/resilience.dart';
import '../core/session/driver_session.dart';
import '../core/widgets/feedback.dart';
import '../features/tasks/task_details_page.dart';
import '../features/tasks/tasks_list_controller.dart';
import 'localization/copy.dart';

/// Bottom navigation shell (Tasks, Profile) for an active or suspended driver.
/// OD-161: the connection banner sits at the top of every tab.
class DriverShell extends ConsumerWidget {
  const DriverShell({super.key, required this.navigationShell});
  final StatefulNavigationShell navigationShell;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final suspended = ref.watch(
      sessionProvider.select((s) => s.asData?.value?.suspended ?? false),
    );
    final connection = ref.watch(connectivityProvider);
    final offline = connection == SyncStatus.offline;
    return Scaffold(
      body: Column(
        children: [
          if (offline)
            ColoredBox(
              color: FleetoraColors.warning.background,
              child: SafeArea(
                bottom: false,
                child: ConnectionBanner(
                  status: connection,
                  labels: ConnectionBannerLabels(
                    offline: context.tr('connection_offline'),
                    syncing: context.tr('connection_syncing'),
                    retry: context.tr('retry'),
                  ),
                  onRetry: () => _retry(ref),
                ),
              ),
            ),
          if (suspended)
            SafeArea(
              top: !offline,
              bottom: false,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(12, 8, 12, 0),
                child: NoticeBox(
                  message: context.tr('suspendedBanner'),
                  tone: StatusTone.warning,
                  icon: Icons.pause_circle_outlined,
                ),
              ),
            ),
          Expanded(
            // The strips above already took the status bar inset.
            child: MediaQuery.removePadding(
              context: context,
              removeTop: offline,
              child: navigationShell,
            ),
          ),
        ],
      ),
      bottomNavigationBar: NavigationBar(
        selectedIndex: navigationShell.currentIndex,
        onDestinationSelected: (index) => navigationShell.goBranch(
          index,
          initialLocation: index == navigationShell.currentIndex,
        ),
        destinations: [
          NavigationDestination(
            icon: const Icon(Icons.local_shipping_outlined),
            label: context.tr('nav_tasks'),
          ),
          NavigationDestination(
            icon: const Icon(Icons.person_outlined),
            label: context.tr('nav_profile'),
          ),
        ],
      ),
    );
  }
}

/// Banner Retry: re-read what is on screen and the account. Only reads; a
/// success clears the banner (OD-161). Writes are never repeated here.
void _retry(WidgetRef ref) {
  ref.invalidate(tasksListProvider);
  ref.invalidate(parcelDetailProvider);
  unawaited(ref.read(sessionProvider.notifier).refreshIdentity());
}
