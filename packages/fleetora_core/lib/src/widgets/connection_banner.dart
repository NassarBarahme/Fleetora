import 'package:flutter/material.dart';

import '../theme/fleetora_colors.dart';

/// Whether the app can reach the server (PRD NFR Availability: visible
/// synchronization status in the driver app).
enum SyncStatus { online, offline, syncing }

class ConnectionBannerLabels {
  const ConnectionBannerLabels({
    required this.offline,
    required this.syncing,
    this.retry,
  });
  final String offline;
  final String syncing;

  /// Label of the optional Retry action (0.6.0).
  final String? retry;
}

/// OD-129 connection/sync banner: a full-width strip, icon plus text, polite
/// live region, not dismissible. Renders nothing while online.
///
/// When offline, [onRetry] with [ConnectionBannerLabels.retry] adds a 48dp
/// Retry text button at the end of the strip; without both it is unchanged.
class ConnectionBanner extends StatelessWidget {
  const ConnectionBanner({
    super.key,
    required this.status,
    required this.labels,
    this.onRetry,
  });
  final SyncStatus status;
  final ConnectionBannerLabels labels;
  final VoidCallback? onRetry;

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
    final retryLabel = labels.retry;
    final onRetry = this.onRetry;
    final retry =
        status == SyncStatus.offline && retryLabel != null && onRetry != null
        ? TextButton(
            onPressed: onRetry,
            style: TextButton.styleFrom(
              foregroundColor: tone.foreground,
              minimumSize: const Size(48, 48),
            ),
            child: Text(retryLabel),
          )
        : null;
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
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      label,
                      style: Theme.of(context).textTheme.bodyMedium
                          ?.copyWith(color: tone.foreground),
                    ),
                    // Under the text, at the end: it never squeezes the
                    // message at large text sizes.
                    if (retry != null)
                      Align(
                        alignment: AlignmentDirectional.centerEnd,
                        child: retry,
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
