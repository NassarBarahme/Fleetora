import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../core/session/driver_session.dart';
import '../core/widgets/feedback.dart';
import '../features/app_config/app_config.dart';
import '../features/app_config/update_required_page.dart';
import 'localization/copy.dart';

/// Bottom navigation shell (owner redesign task): Home, Tasks, History and
/// Account (الرئيسية, المهام, السجل, حسابي) for an active or suspended
/// driver. Each tab keeps its own state and scroll position; Android back on
/// another tab goes to Home first, then leaves the app. The slim offline
/// message sits under each screen's header ([OfflineStrip]); the suspended
/// notice sits above the screens. OD-177: when the server's minimum version
/// is above the installed one, the whole shell is replaced by the update
/// screen.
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
    return BackButtonListener(
      // Another tab at its root: back goes Home; Home at its root: the
      // router lets the app close. A pushed page pops as usual.
      onBackButtonPressed: () async {
        if (navigationShell.currentIndex == 0) return false;
        if (GoRouter.of(context).canPop()) return false;
        navigationShell.goBranch(0);
        return true;
      },
      child: Scaffold(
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
                    icon: Icons.pause_circle_outlined,
                  ),
                ),
              ),
            Expanded(
              // The notice above already took the status bar inset.
              child: MediaQuery.removePadding(
                context: context,
                removeTop: suspended,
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
            (Icons.home_outlined, Icons.home, context.tr('nav_home')),
            (
              Icons.assignment_outlined,
              Icons.assignment,
              context.tr('nav_tasks'),
            ),
            (Icons.history_outlined, Icons.history, context.tr('nav_history')),
            (Icons.person_outlined, Icons.person, context.tr('nav_account')),
          ],
        ),
      ),
    );
  }
}

/// The four-destination bar (owner redesign task): a white surface with a
/// 1px divider on top; each item is an icon over its 12 label. The selected
/// item has the filled icon, a navy label and a 3dp amber bar on its top
/// edge; the others are outlined and muted. Tabs for TalkBack ("History, tab
/// 3 of 4"). Labels grow up to 150% like the platform's own bars and are
/// never cut (scaled down to fit their share).
class _BottomNav extends StatelessWidget {
  const _BottomNav({
    required this.selected,
    required this.onSelected,
    required this.items,
  });
  final int selected;
  final ValueChanged<int> onSelected;
  final List<(IconData, IconData, String)> items;

  @override
  Widget build(BuildContext context) => MediaQuery.withClampedTextScaling(
    maxScaleFactor: 1.5,
    child: Builder(builder: _bar),
  );

  Widget _bar(BuildContext context) {
    final label = Theme.of(context).textTheme.labelMedium;
    return Material(
      key: const Key('shell.nav'),
      color: FleetoraColors.surface,
      // The divider is its own line above the tabs, outside every tab.
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Divider(height: 1, thickness: 1, color: FleetoraColors.border),
          SafeArea(
            top: false,
            // Whole-pixel tab widths (the remainder split at the ends), so
            // labels never sit on half pixels and stay crisp.
            child: LayoutBuilder(
              builder: (context, constraints) {
                final tab = (constraints.maxWidth / items.length)
                    .floorToDouble();
                final rest = constraints.maxWidth - tab * items.length;
                final lead = (rest / 2).floorToDouble();
                return Padding(
                  padding: EdgeInsetsDirectional.only(start: lead),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      for (final (index, (icon, filled, text)) in items.indexed)
                        SizedBox(
                          width: tab,
                          child: _NavItem(
                            key: Key('shell.nav.$index'),
                            icon: index == selected ? filled : icon,
                            label: text,
                            selected: index == selected,
                            style: label,
                            hint: MaterialLocalizations.of(context).tabLabel(
                              tabIndex: index + 1,
                              tabCount: items.length,
                            ),
                            onTap: () => onSelected(index),
                          ),
                        ),
                    ],
                  ),
                );
              },
            ),
          ),
        ],
      ),
    );
  }
}

class _NavItem extends StatelessWidget {
  const _NavItem({
    super.key,
    required this.icon,
    required this.label,
    required this.selected,
    required this.style,
    required this.hint,
    required this.onTap,
  });
  final IconData icon;
  final String label;
  final bool selected;
  final TextStyle? style;
  final String hint;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    // Icons: navy filled when selected, muted outlined otherwise. Labels are
    // semibold and dark in both states (navy / navyHover, over 12:1 on
    // white), so their strokes stay solid at small sizes; the selected state
    // is also the filled icon and the amber bar, never color alone.
    final color = selected
        ? FleetoraColors.navy
        : FleetoraColors.mutedForeground;
    final labelColor = selected
        ? FleetoraColors.navy
        : FleetoraColors.navyHover;
    return Semantics(
      selected: selected,
      button: true,
      inMutuallyExclusiveGroup: true,
      label: label,
      hint: hint,
      onTap: onTap,
      excludeSemantics: true,
      child: InkWell(
        onTap: onTap,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 56),
          child: Stack(
            children: [
              // The 3dp amber indicator on the item's top edge.
              PositionedDirectional(
                top: 0,
                start: 20,
                end: 20,
                child: AnimatedOpacity(
                  duration: FleetoraMotion.of(context),
                  opacity: selected ? 1 : 0,
                  child: Container(
                    key: selected ? const Key('shell.nav.indicator') : null,
                    height: 3,
                    decoration: const BoxDecoration(
                      color: FleetoraColors.amber,
                      borderRadius: BorderRadius.vertical(
                        bottom: Radius.circular(3),
                      ),
                    ),
                  ),
                ),
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(4, 8, 4, 6),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Icon(icon, size: 24, color: color),
                    const SizedBox(height: 2),
                    // Never shrunk or cut: a long label wraps to a second
                    // line and the bar grows with it.
                    Text(
                      label,
                      maxLines: 2,
                      textAlign: TextAlign.center,
                      style: style?.copyWith(
                        color: labelColor,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
