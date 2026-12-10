import 'dart:async';

import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/localization/copy.dart';
import '../../core/session/driver_session.dart';
import '../../core/widgets/feedback.dart';
import '../tasks/data/tasks_repository.dart';
import 'location_source.dart';
import 'sharing_controller.dart';

/// Location sharing on/off indicator with its start or stop control, on the
/// Tasks tab and Profile. The state is always in words and an icon, never
/// color alone. Hidden with sample data (no real session to share with).
class SharingCard extends ConsumerWidget {
  const SharingCard({super.key, this.compact = false});

  /// One line for the top of the Tasks list: state and the start/stop control
  /// (plus any message), so the tasks stay in view. Profile shows it in full.
  final bool compact;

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
    final text = Theme.of(context).textTheme;
    final on = status.sharing || status.phase == SharingPhase.stopping;
    final unknown = status.phase == SharingPhase.unknown;
    final stateKey = on
        ? 'sharing_on'
        : unknown
        ? 'sharing_unknown'
        : 'sharing_off';
    final message = status.messageKey;
    final access = status.access;
    if (compact) {
      return Padding(
        key: const Key('sharing.card'),
        padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Icon(
                  on ? Icons.location_on_outlined : Icons.location_off_outlined,
                  size: 20,
                  color: on
                      ? FleetoraColors.toneColors(StatusTone.success).foreground
                      : FleetoraColors.mutedForeground,
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Semantics(
                    liveRegion: true,
                    child: Text(
                      context.tr(stateKey),
                      key: const Key('sharing.state'),
                      style: text.bodyMedium,
                    ),
                  ),
                ),
                if (on)
                  // A short label beside the state; the tooltip and the
                  // accessible name keep the full action.
                  Flexible(
                    child: Tooltip(
                      message: context.tr('sharing_stop'),
                      child: TextButton.icon(
                        key: const Key('sharing.stop'),
                        style: _compactAction,
                        onPressed: status.busy
                            ? null
                            : () => unawaited(controller.stop()),
                        icon: const Icon(Icons.stop_circle_outlined, size: 18),
                        label: Text(context.tr('sharing_stopShort')),
                      ),
                    ),
                  )
                else if (unknown)
                  Flexible(
                    child: TextButton(
                      key: const Key('sharing.check'),
                      style: _compactAction,
                      onPressed: () => unawaited(controller.restore()),
                      child: Text(context.tr('sharing_check')),
                    ),
                  )
                else if (!suspended)
                  Flexible(
                    child: TextButton(
                      key: const Key('sharing.start'),
                      style: _compactAction,
                      onPressed: status.busy
                          ? null
                          : () => _startWithConsent(context, controller),
                      child: Text(context.tr('sharing_start')),
                    ),
                  ),
              ],
            ),
            if (message != null)
              NoticeBox(
                key: const Key('sharing.message'),
                message: _message(context, message, status.retryAfterSeconds),
                tone: StatusTone.warning,
                icon: Icons.error_outlined,
              ),
          ],
        ),
      );
    }
    return Card(
      key: const Key('sharing.card'),
      margin: const EdgeInsets.fromLTRB(16, 8, 16, 4),
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Semantics(
              container: true,
              liveRegion: true,
              child: Row(
                children: [
                  Icon(
                    on
                        ? Icons.location_on_outlined
                        : Icons.location_off_outlined,
                    color: on
                        ? FleetoraColors.toneColors(StatusTone.success)
                              .foreground
                        : FleetoraColors.mutedForeground,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      context.tr(stateKey),
                      key: const Key('sharing.state'),
                      style: text.titleSmall,
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 4),
            // Its own node, so it is read after the state above it.
            Semantics(
              container: true,
              child: Text(
                context.tr(
                  on
                      ? 'sharing_onBody'
                      : unknown
                      ? 'sharing_unknownBody'
                      : 'sharing_offBody',
                ),
                style: text.bodyMedium?.copyWith(
                  color: FleetoraColors.mutedForeground,
                ),
              ),
            ),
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
            const SizedBox(height: 12),
            if (unknown)
              FleetoraButton(
                key: const Key('sharing.check'),
                label: context.tr('sharing_check'),
                icon: Icons.refresh_outlined,
                expand: true,
                onPressed: () => unawaited(controller.restore()),
              )
            else if (on)
              FleetoraButton(
                key: const Key('sharing.stop'),
                label: context.tr('sharing_stop'),
                icon: Icons.location_off_outlined,
                expand: true,
                pending: status.phase == SharingPhase.stopping,
                onPressed: status.busy
                    ? null
                    : () => unawaited(controller.stop()),
              )
            else ...[
              FleetoraButton(
                key: const Key('sharing.start'),
                label: context.tr('sharing_start'),
                icon: Icons.location_on_outlined,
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
                          locationServices:
                              access == LocationAccess.serviceDisabled,
                        ),
                  ),
                ),
              ],
            ],
          ],
        ),
      ),
    );
  }

  /// 48dp tall, tight sides, so the compact row stays one line.
  static final _compactAction = TextButton.styleFrom(
    minimumSize: const Size(48, 48),
    padding: const EdgeInsets.symmetric(horizontal: 12),
    visualDensity: VisualDensity.standard,
  );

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
