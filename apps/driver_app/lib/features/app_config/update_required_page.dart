import 'dart:async';

import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../app/localization/copy.dart';
import '../../core/widgets/layout.dart';
import 'app_config.dart';

/// Opens the store page of a future update link (OD-177 hook). Returns false
/// when nothing could open it.
final storeLauncherProvider = Provider<Future<bool> Function(Uri uri)>(
  (ref) => (uri) async {
    try {
      return await launchUrl(uri, mode: LaunchMode.externalApplication);
    } on PlatformException {
      return false;
    }
  },
);

/// The update gate (OD-177, DESIGN_SYSTEM_MOBILE.md §14.3): full screen,
/// calm, cannot be dismissed or left with Back. Shows the installed and the
/// required version and asks the driver to install the latest build or
/// contact the company. A store button appears only when the server sends a
/// store link (none today).
class UpdateRequiredPage extends ConsumerWidget {
  const UpdateRequiredPage({super.key, required this.requirement});
  final UpdateRequirement requirement;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final text = Theme.of(context).textTheme;
    final store = requirement.storeUrl;
    return PopScope(
      canPop: false,
      child: Scaffold(
        key: const Key('update.gate'),
        body: SafeArea(
          child: Center(
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(24),
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 480),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    const Icon(
                      Icons.system_update_outlined,
                      size: 48,
                      color: FleetoraColors.navy,
                    ),
                    const SizedBox(height: 16),
                    Semantics(
                      header: true,
                      child: Text(
                        context.tr('update_title'),
                        textAlign: TextAlign.center,
                        style: text.titleLarge?.copyWith(
                          color: FleetoraColors.navy,
                        ),
                      ),
                    ),
                    const SizedBox(height: 8),
                    Text(
                      context.tr('update_body'),
                      textAlign: TextAlign.center,
                      style: text.bodyMedium?.copyWith(
                        color: FleetoraColors.mutedForeground,
                      ),
                    ),
                    const SizedBox(height: 24),
                    SectionCard(
                      children: [
                        _VersionRow(
                          rowKey: const Key('update.installed'),
                          label: context.tr('update_installed'),
                          value: requirement.installed,
                        ),
                        const Divider(height: 16, color: FleetoraColors.border),
                        _VersionRow(
                          rowKey: const Key('update.required'),
                          label: context.tr('update_required'),
                          value: requirement.required,
                        ),
                      ],
                    ),
                    if (store != null) ...[
                      const SizedBox(height: 24),
                      FleetoraButton(
                        key: const Key('update.store'),
                        label: context.tr('update_store'),
                        icon: Icons.open_in_new_outlined,
                        expand: true,
                        onPressed: () =>
                            unawaited(ref.read(storeLauncherProvider)(store)),
                      ),
                    ],
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _VersionRow extends StatelessWidget {
  const _VersionRow({
    required this.rowKey,
    required this.label,
    required this.value,
  });
  final Key rowKey;
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return MergeSemantics(
      child: Wrap(
        alignment: WrapAlignment.spaceBetween,
        spacing: 8,
        runSpacing: 4,
        children: [
          Text(
            label,
            style: text.bodyMedium?.copyWith(
              color: FleetoraColors.mutedForeground,
            ),
          ),
          Text(
            value,
            key: rowKey,
            textDirection: TextDirection.ltr,
            style: text.bodyMedium?.copyWith(
              fontWeight: FontWeight.w600,
              color: FleetoraColors.navy,
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
          ),
        ],
      ),
    );
  }
}
