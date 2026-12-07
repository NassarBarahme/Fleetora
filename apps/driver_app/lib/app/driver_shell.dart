import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../core/session/driver_session.dart';
import '../core/widgets/feedback.dart';
import 'localization/copy.dart';

/// Bottom navigation shell (Tasks, Profile) for an active or suspended driver.
class DriverShell extends ConsumerWidget {
  const DriverShell({super.key, required this.navigationShell});
  final StatefulNavigationShell navigationShell;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final suspended = ref.watch(
      sessionProvider.select((s) => s.asData?.value?.suspended ?? false),
    );
    return Scaffold(
      body: Column(
        children: [
          if (suspended)
            SafeArea(
              bottom: false,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(12, 8, 12, 0),
                child: NoticeBox(
                  message: context.tr('suspendedBanner'),
                  tone: StatusTone.warning,
                  icon: Icons.pause_circle_outline,
                ),
              ),
            ),
          Expanded(child: navigationShell),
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
            selectedIcon: const Icon(Icons.local_shipping),
            label: context.tr('nav_tasks'),
          ),
          NavigationDestination(
            icon: const Icon(Icons.person_outline),
            selectedIcon: const Icon(Icons.person),
            label: context.tr('nav_profile'),
          ),
        ],
      ),
    );
  }
}
