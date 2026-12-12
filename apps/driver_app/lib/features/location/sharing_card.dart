import 'dart:async';

import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/localization/copy.dart';
import '../../core/session/driver_session.dart';
import '../../core/widgets/a11y.dart';
import '../../core/widgets/feedback.dart';
import '../../core/widgets/layout.dart';
import '../tasks/data/tasks_repository.dart';
import 'location_source.dart';
import 'sharing_controller.dart';

/// Location sharing state and its start or stop control, from one source of
/// truth ([sharingProvider]) on Home (the location pill's sheet) and Account
/// (owner redesign task). The state is always in words (and an icon or dot),
/// never color alone. Hidden with sample data (no real session to share
/// with). Consent, permissions and stop behave the same everywhere.
///
/// [bare]: without its own card frame, inside a sheet or a grouped surface
/// (never a card inside a card).
class SharingCard extends ConsumerWidget {
  const SharingCard({super.key, this.bare = false});

  final bool bare;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    if (ref.watch(tasksSourceProvider) != TasksSource.api) {
      return const SizedBox.shrink();
    }
    final status = ref.watch(sharingProvider);
    final suspended = ref.watch(
      sessionProvider.select((s) => s.asData?.value?.suspended ?? false),
    );
    final controller = ref.read(sharingProvider.notifier);
    final on = status.sharing || status.phase == SharingPhase.stopping;
    final unknown = status.phase == SharingPhase.unknown;
    final message = status.messageKey;
    return _card(
      context,
      ref,
      status,
      controller,
      on: on,
      unknown: unknown,
      suspended: suspended,
      message: message,
    );
  }

  Widget _card(
    BuildContext context,
    WidgetRef ref,
    SharingStatus status,
    SharingController controller, {
    required bool on,
    required bool unknown,
    required bool suspended,
    required String? message,
  }) {
    final text = Theme.of(context).textTheme;
    final access = status.access;
    final badge = on
        ? ('ACTIVE', 'sharing_badgeOn', Icons.location_on_outlined)
        : unknown
        ? ('NONE', 'sharing_badgeUnknown', Icons.help_outlined)
        : ('INACTIVE', 'sharing_badgeOff', Icons.location_off_outlined);
    final children = <Widget>[
      Row(
        children: [
          Expanded(
            child: Text(context.tr('sharing_title'), style: text.titleSmall),
          ),
          const SizedBox(width: 8),
          Semantics(
            liveRegion: true,
            container: true,
            child: NamedBadge(
              key: const Key('sharing.state'),
              kind: BadgeKind.sharing,
              status: badge.$1,
              label: context.tr(badge.$2),
              icon: badge.$3,
            ),
          ),
        ],
      ),
      const SizedBox(height: 8),
      Text(
        context.tr(
          on
              ? 'sharing_onBody'
              : unknown
              ? 'sharing_unknownBody'
              : 'sharing_offBody',
        ),
        style: text.bodyMedium?.copyWith(color: FleetoraColors.mutedForeground),
      ),
      // Who sees it, also before sharing starts.
      if (!on && !unknown) ...[
        const SizedBox(height: 4),
        Text(
          context.tr('sharing_whoSees'),
          key: const Key('sharing.whoSees'),
          style: text.bodyMedium?.copyWith(
            color: FleetoraColors.mutedForeground,
          ),
        ),
      ],
      if (on && !status.notificationsAllowed) ...[
        const SizedBox(height: 8),
        NoticeBox(message: context.tr('sharing_notificationsOff')),
      ],
      if (message != null) ...[
        const SizedBox(height: 8),
        // OD-161: a lost connection is information, not an error.
        NoticeBox(
          key: const Key('sharing.message'),
          message: _message(context, message, status.retryAfterSeconds),
          tone: message == 'sharing_connectionLost'
              ? StatusTone.info
              : StatusTone.warning,
          icon: message == 'sharing_connectionLost'
              ? Icons.cloud_off_outlined
              : Icons.error_outlined,
        ),
      ],
      const SizedBox(height: 16),
      if (unknown)
        FleetoraButton(
          key: const Key('sharing.check'),
          label: context.tr('sharing_check'),
          icon: Icons.refresh_outlined,
          variant: FleetoraButtonVariant.outline,
          expand: true,
          onPressed: () => unawaited(controller.restore()),
        )
      else if (on)
        FleetoraButton(
          key: const Key('sharing.stop'),
          label: context.tr('sharing_stopButton'),
          icon: Icons.location_off_outlined,
          variant: FleetoraButtonVariant.outline,
          expand: true,
          pending: status.phase == SharingPhase.stopping,
          onPressed: status.busy ? null : () => unawaited(controller.stop()),
        )
      else ...[
        FleetoraButton(
          key: const Key('sharing.start'),
          label: context.tr('sharing_startButton'),
          icon: Icons.location_on_outlined,
          variant: FleetoraButtonVariant.navy,
          expand: true,
          pending: status.phase == SharingPhase.starting,
          onPressed: suspended || status.busy
              ? null
              : () => _startWithConsent(context, controller),
        ),
        if (suspended) ...[
          const SizedBox(height: 8),
          Text(
            context.tr('sharing_suspendedReason'),
            key: const Key('sharing.suspendedReason'),
            style: text.bodyMedium?.copyWith(
              color: FleetoraColors.mutedForeground,
            ),
          ),
        ],
        if (access == LocationAccess.deniedForever ||
            access == LocationAccess.serviceDisabled) ...[
          const SizedBox(height: 8),
          FleetoraButton(
            key: const Key('sharing.settings'),
            label: context.tr('sharing_openSettings'),
            icon: Icons.settings_outlined,
            variant: FleetoraButtonVariant.outline,
            expand: true,
            onPressed: () => unawaited(
              ref
                  .read(locationSourceProvider)
                  .openSettings(
                    locationServices: access == LocationAccess.serviceDisabled,
                  ),
            ),
          ),
        ],
      ],
    ];
    return bare
        ? Column(
            key: const Key('sharing.card'),
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: children,
          )
        : SectionCard(key: const Key('sharing.card'), children: children);
  }

  static String _message(BuildContext context, String key, int? seconds) {
    final text = context.tr(key);
    return seconds == null ? text : text.replaceAll('SECONDS', '$seconds');
  }

  /// Every start asks for explicit consent first (DRIVER_API_V1 §3.4).
  static Future<void> _startWithConsent(
    BuildContext context,
    SharingController controller,
  ) async {
    final consented = await Navigator.of(context).push<bool>(
      MaterialPageRoute(
        fullscreenDialog: true,
        builder: (_) => const SharingConsentPage(),
      ),
    );
    if (consented == true) await controller.start();
  }
}

/// What is collected, when, who sees it and how to stop, before any start.
class SharingConsentPage extends StatelessWidget {
  const SharingConsentPage({super.key});

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    Widget section(String title, String body) => Padding(
      padding: const EdgeInsets.only(bottom: 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Semantics(
            header: true,
            child: Text(context.tr(title), style: text.titleSmall),
          ),
          const SizedBox(height: 4),
          Text(context.tr(body), style: text.bodyMedium),
        ],
      ),
    );
    return Scaffold(
      appBar: AppBar(title: Text(context.tr('consent_title'))),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            section('consent_whatTitle', 'consent_what'),
            section('consent_whenTitle', 'consent_when'),
            section('consent_whoTitle', 'consent_who'),
            section('consent_stopTitle', 'consent_stop'),
            section('consent_permissionsTitle', 'consent_permissions'),
          ],
        ),
      ),
      bottomNavigationBar: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              FleetoraButton(
                key: const Key('consent.cancel'),
                label: context.tr('cancel'),
                expand: true,
                autofocus: true,
                onPressed: () => Navigator.of(context).pop(false),
              ),
              const SizedBox(height: 12),
              FleetoraButton(
                key: const Key('consent.accept'),
                label: context.tr('consent_accept'),
                variant: FleetoraButtonVariant.primary,
                expand: true,
                onPressed: () => Navigator.of(context).pop(true),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
