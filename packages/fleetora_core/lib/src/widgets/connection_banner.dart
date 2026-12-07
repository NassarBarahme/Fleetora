import 'package:flutter/material.dart';

import '../theme/fleetora_colors.dart';

/// Whether the app can reach the server (PRD NFR Availability: visible
/// synchronization status in the driver app).
enum SyncStatus { online, offline, syncing }

class ConnectionBannerLabels {
  const ConnectionBannerLabels({required this.offline, required this.syncing});
  final String offline;
  final String syncing;
}

/// OD-129 connection/sync banner: a full-width strip, icon plus text, polite
/// live region, not dismissible. Renders nothing while online.
class ConnectionBanner extends StatelessWidget {
  const ConnectionBanner({
    super.key,
    required this.status,
    required this.labels,
  });
  final SyncStatus status;
  final ConnectionBannerLabels labels;

  @override
  Widget build(BuildContext context) {
    final (tone, icon, label) = switch (status) {
      SyncStatus.online => (null, null, null),
      SyncStatus.offline => (
        FleetoraColors.warning,
        Icons.cloud_off_outlined,
        labels.offline,
      ),
      SyncStatus.syncing => (
        FleetoraColors.info,
        Icons.sync_outlined,
        labels.syncing,
      ),
    };
    if (tone == null || icon == null || label == null) {
      return const SizedBox.shrink();
    }
    return Semantics(
      key: const Key('connectionBanner'),
      container: true,
      liveRegion: true,
      child: DecoratedBox(
        decoration: BoxDecoration(
          color: tone.background,
          border: Border(bottom: BorderSide(color: tone.border)),
        ),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
          child: Row(
            children: [
              Icon(icon, size: 20, color: tone.foreground),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  label,
                  style: Theme.of(context).textTheme.bodyMedium
                      ?.copyWith(color: tone.foreground),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
