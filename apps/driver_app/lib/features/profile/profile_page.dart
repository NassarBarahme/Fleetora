import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/localization/copy.dart';
import '../../app/localization/locale_state.dart';
import '../../core/session/driver_session.dart';
import '../../core/widgets/feedback.dart';

/// Placeholder Profile tab: who is signed in, language and sign-out.
class ProfilePage extends ConsumerWidget {
  const ProfilePage({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final driver = ref.watch(sessionProvider).asData?.value;
    if (driver == null) return const SizedBox.shrink();
    return Scaffold(
      appBar: AppBar(title: Text(context.tr('profile_title'))),
      body: ListView(
        padding: const EdgeInsets.symmetric(vertical: 8),
        children: [
          ListTile(
            title: Text(context.tr('profile_name')),
            subtitle: Text(driver.name),
          ),
          ListTile(
            title: Text(context.tr('profile_phone')),
            subtitle: Align(
              alignment: AlignmentDirectional.centerStart,
              child: PhoneText(driver.phone),
            ),
          ),
          ListTile(
            title: Text(context.tr('profile_status')),
            subtitle: Text(
              context.tr(
                driver.suspended ? 'profile_suspended' : 'profile_active',
              ),
            ),
          ),
          const Divider(),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 8),
            child: Align(
              alignment: AlignmentDirectional.centerStart,
              child: LanguageButton(
                onPressed: ref.read(localeProvider.notifier).toggle,
              ),
            ),
          ),
          Padding(
            padding: const EdgeInsets.all(16),
            child: FleetoraButton(
              label: context.tr('signOut'),
              icon: Icons.logout_outlined,
              onPressed: ref.read(sessionProvider.notifier).logout,
            ),
          ),
        ],
      ),
    );
  }
}
