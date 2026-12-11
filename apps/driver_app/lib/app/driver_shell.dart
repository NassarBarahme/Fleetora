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
      bottomNavigationBar: _BottomNav(
        selected: navigationShell.currentIndex,
        onSelected: (index) => navigationShell.goBranch(
          index,
          initialLocation: index == navigationShell.currentIndex,
        ),
        items: [
          (Icons.local_shipping_outlined, context.tr('nav_tasks')),
          (Icons.person_outlined, context.tr('nav_profile')),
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

/// The two-destination bar on navy (OD-130, OD-166): the selected item is an
/// amber pill with a navy icon and label; the other is muted. Tabs for
/// TalkBack ("Tasks, tab 1 of 2"). With large text the label goes under the
/// icon inside the pill, so it is never cut.
class _BottomNav extends StatelessWidget {
  const _BottomNav({
    required this.selected,
    required this.onSelected,
    required this.items,
  });
  final int selected;
  final ValueChanged<int> onSelected;
  final List<(IconData, String)> items;

  // Navigation labels grow up to 150%, like the platform's own bars, and
  // go under the icon when they would not fit beside it: never cut.
  @override
  Widget build(BuildContext context) => MediaQuery.withClampedTextScaling(
    maxScaleFactor: 1.5,
    child: Builder(builder: _bar),
  );

  Widget _bar(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final stacked = MediaQuery.textScalerOf(context).scale(12) > 14;
    return Material(
      key: const Key('shell.nav'),
      color: FleetoraColors.navy,
      child: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 8),
          child: Row(
            children: [
              for (final (index, (icon, label)) in items.indexed)
                Expanded(
                  child: Semantics(
                    selected: index == selected,
                    button: true,
                    inMutuallyExclusiveGroup: true,
                    label: label,
                    hint: MaterialLocalizations.of(context)
                        .tabLabel(tabIndex: index + 1, tabCount: items.length),
                    onTap: () => onSelected(index),
                    excludeSemantics: true,
                    child: InkWell(
                      key: Key('shell.nav.$index'),
                      borderRadius: BorderRadius.circular(999),
                      onTap: () => onSelected(index),
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(minHeight: 48),
                        child: Center(
                          heightFactor: 1,
                          child: _NavPill(
                            icon: icon,
                            label: label,
                            selected: index == selected,
                            stacked: stacked,
                            // Stacked (large text): the 12 navigation role.
                            style: stacked ? text.labelMedium : text.labelLarge,
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _NavPill extends StatelessWidget {
  const _NavPill({
    required this.icon,
    required this.label,
    required this.selected,
    required this.stacked,
    required this.style,
  });
  final IconData icon;
  final String label;
  final bool selected;
  final bool stacked;
  final TextStyle? style;

  @override
  Widget build(BuildContext context) {
    final color = selected ? FleetoraColors.navy : FleetoraColors.navyMuted;
    final children = [
      Icon(icon, size: 22, color: color),
      SizedBox(width: stacked ? 0 : 8, height: stacked ? 2 : 0),
      Flexible(
        child: Text(
          label,
          textAlign: TextAlign.center,
          style: style?.copyWith(color: color),
        ),
      ),
    ];
    return Container(
      padding: EdgeInsets.symmetric(horizontal: stacked ? 12 : 16, vertical: 8),
      decoration: BoxDecoration(
        color: selected ? FleetoraColors.amber : null,
        borderRadius: BorderRadius.circular(999),
      ),
      child: stacked
          ? Column(mainAxisSize: MainAxisSize.min, children: children)
          : Row(mainAxisSize: MainAxisSize.min, children: children),
    );
  }
}
