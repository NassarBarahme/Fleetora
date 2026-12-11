import 'dart:async';

import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../core/networking/resilience.dart';
import '../core/session/driver_session.dart';
import '../core/widgets/feedback.dart';
import '../features/app_config/app_config.dart';
import '../features/app_config/update_required_page.dart';
import '../features/history/history_controller.dart';
import '../features/tasks/task_details_page.dart';
import '../features/tasks/tasks_list_controller.dart';
import 'localization/copy.dart';

/// Bottom navigation shell (Tasks, History, Profile; OD-174) for an active or
/// suspended driver. OD-161: the connection banner sits at the top of every
/// tab. OD-177: when the server's minimum version is above the installed
/// one, the whole shell is replaced by the update screen.
class DriverShell extends ConsumerWidget {
  const DriverShell({super.key, required this.navigationShell});
  final StatefulNavigationShell navigationShell;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final suspended = ref.watch(
      sessionProvider.select((s) => s.asData?.value?.suspended ?? false),
    );
    final update = ref.watch(updateRequirementProvider);
    if (update != null) {
      // Back is consumed here, before the router: the gate cannot be left
      // and the (unmounted) tab navigators are never asked to pop.
      return BackButtonListener(
        onBackButtonPressed: () async => true,
        child: UpdateRequiredPage(requirement: update),
      );
    }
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
          (Icons.history_outlined, context.tr('nav_history')),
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
  ref.invalidate(historyListProvider);
  ref.invalidate(daySummaryProvider);
  unawaited(ref.read(sessionProvider.notifier).refreshIdentity());
}

/// The three-destination bar on navy (OD-130, OD-166, OD-174): the selected
/// item is an amber pill with a navy icon and label; the others are muted.
/// Tabs for TalkBack ("History, tab 2 of 3"). With large text the label goes under the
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

  /// Whether every label fits beside its icon in an equal share of
  /// [width]; otherwise all labels go under their icons (never cut or
  /// broken inside a word, OD-166 §13.6).
  bool _fitsBeside(BuildContext context, double width, TextStyle? style) {
    final share = (width - 16) / items.length;
    for (final (_, label) in items) {
      final painter = TextPainter(
        text: TextSpan(text: label, style: style),
        textDirection: Directionality.of(context),
        textScaler: MediaQuery.textScalerOf(context),
        maxLines: 1,
      )..layout();
      final needed = 16 * 2 + 22 + 8 + painter.width;
      painter.dispose();
      if (needed > share) return false;
    }
    return true;
  }

  Widget _bar(BuildContext context) => LayoutBuilder(
    builder: (context, constraints) => _barFor(context, constraints.maxWidth),
  );

  Widget _barFor(BuildContext context, double width) {
    final text = Theme.of(context).textTheme;
    final stacked =
        MediaQuery.textScalerOf(context).scale(12) > 14 ||
        !_fitsBeside(context, width, text.labelLarge);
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
