import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/localization/copy.dart';
import '../../app/localization/locale_state.dart';
import '../../core/app_info/app_version.dart';
import '../../core/session/driver_identity.dart';
import '../../core/session/driver_session.dart';
import '../../core/widgets/feedback.dart';
import '../../core/widgets/layout.dart';
import '../../core/widgets/offline_strip.dart';
import '../../core/widgets/surfaces.dart';
import '../location/sharing_card.dart';
import '../location/sharing_controller.dart';
import '../tasks/data/tasks_repository.dart';

/// Account tab (حسابي, owner redesign task; the content of OD-166 §13.5): a
/// header block with the driver's initials, name, phone and account status
/// (dot and text); the Location section (the same sharing state as the Home
/// pill) and the App section (language, version), each one grouped surface;
/// and Log out at the end, confirmed first.
class ProfilePage extends ConsumerWidget {
  const ProfilePage({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final driver = ref.watch(sessionProvider).asData?.value;
    if (driver == null) return const SizedBox.shrink();
    final sample = ref.watch(tasksSourceProvider) != TasksSource.api;
    return Scaffold(
      appBar: LightAppBar(title: context.tr('profile_title')),
      body: Column(
        children: [
          const OfflineStrip(),
          Expanded(child: _content(context, ref, driver, sample)),
        ],
      ),
    );
  }

  Widget _content(
    BuildContext context,
    WidgetRef ref,
    DriverIdentity driver,
    bool sample,
  ) => ListView(
    padding: const EdgeInsets.fromLTRB(
      Gaps.screen,
      Gaps.screen,
      Gaps.screen,
      24,
    ),
    children: [
      _Header(
        name: driver.name,
        phone: driver.phone,
        suspended: driver.suspended,
      ),
      if (!sample) ...[
        SectionHeader(title: context.tr('profile_sectionLocation')),
        const GroupedSurface(
          children: [
            Padding(
              padding: EdgeInsets.all(16),
              child: SharingCard(bare: true),
            ),
          ],
        ),
      ],
      SectionHeader(title: context.tr('profile_sectionApp')),
      const _AppCard(),
      const SizedBox(height: 32),
      FleetoraButton(
        key: const Key('profile.signOut'),
        label: context.tr('signOut'),
        icon: Icons.logout_outlined,
        variant: FleetoraButtonVariant.dangerOutline,
        expand: true,
        onPressed: () => _signOut(context, ref),
      ),
    ],
  );

  /// Confirmed in the core ConfirmDialog; then sharing stops before the
  /// session ends (DRIVER_API_V1 §3.4), as before.
  static Future<void> _signOut(BuildContext context, WidgetRef ref) async {
    final label = context.tr('signOut');
    final confirmed = await showConfirmDialog(
      context,
      title: label,
      consequence: context.tr('signOut_confirmBody'),
      confirmLabel: label,
      cancelLabel: context.tr('cancel'),
      destructive: true,
    );
    if (!confirmed) return;
    await ref.read(sharingProvider.notifier).stopForSignOut();
    await ref.read(sessionProvider.notifier).logout();
  }
}

class _Header extends StatelessWidget {
  const _Header({
    required this.name,
    required this.phone,
    required this.suspended,
  });
  final String name;
  final String? phone;
  final bool suspended;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return Padding(
      key: const Key('profile.header'),
      padding: const EdgeInsets.only(top: 8),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          InitialsAvatar(name: name),
          const SizedBox(width: 16),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  name,
                  key: const Key('profile.name'),
                  style: text.titleLarge?.copyWith(color: FleetoraColors.navy),
                ),
                const SizedBox(height: 2),
                PhoneText(
                  phone,
                  style: text.bodyMedium?.copyWith(
                    color: FleetoraColors.mutedForeground,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
                const SizedBox(height: 8),
                StatusLine(
                  key: const Key('profile.status'),
                  status: suspended ? 'SUSPENDED' : 'ACTIVE',
                  semanticsKey: 'a11y_account',
                  label: context.tr(
                    suspended ? 'profile_suspended' : 'profile_active',
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// Language and version in one grouped surface, rows ≥ 48dp with a 1px
/// divider.
class _AppCard extends ConsumerWidget {
  const _AppCard();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final text = Theme.of(context).textTheme;
    final muted = text.bodyMedium?.copyWith(
      color: FleetoraColors.mutedForeground,
    );
    final version = ref.watch(appVersionProvider).value;
    return GroupedSurface(
      children: [
        // Switches to the other language, as the language button did.
        Semantics(
          button: true,
          child: InkWell(
            key: const Key('profile.language'),
            onTap: ref.read(localeProvider.notifier).toggle,
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 48),
              child: Padding(
                padding: const EdgeInsetsDirectional.fromSTEB(16, 12, 8, 12),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(
                        context.tr('profile_language'),
                        style: text.bodyLarge,
                      ),
                    ),
                    const SizedBox(width: 8),
                    Text(context.tr('profile_languageCurrent'), style: muted),
                    ExcludeSemantics(
                      child: // Mirrors itself in RTL: points to the end.
                      Icon(
                        Icons.chevron_right_outlined,
                        color: FleetoraColors.mutedForeground,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
        // One 48dp stop: the label, then the selectable version.
        MergeSemantics(
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 48),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      context.tr('profile_version'),
                      style: text.bodyLarge,
                    ),
                  ),
                  const SizedBox(width: 8),
                  // Selectable, for support.
                  SelectableText(
                    version ?? '—',
                    key: const Key('profile.version'),
                    textDirection: TextDirection.ltr,
                    style: muted?.copyWith(
                      fontFeatures: const [FontFeature.tabularFigures()],
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ],
    );
  }
}
