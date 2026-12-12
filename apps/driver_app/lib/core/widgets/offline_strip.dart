import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/localization/copy.dart';
import '../networking/resilience.dart';

/// The slim offline message under a screen's header (owner redesign task;
/// the OD-161 rules unchanged: shown after 2 s without an answer, hidden on
/// the next answer, a polite live region, never dismissible). At least 32dp,
/// one line at normal text size. Pull to refresh and the screen's own error
/// state re-read the data.
class OfflineStrip extends ConsumerWidget {
  const OfflineStrip({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    if (ref.watch(connectivityProvider) != SyncStatus.offline) {
      return const SizedBox.shrink();
    }
    final tone = FleetoraColors.warning;
    return Semantics(
      key: const Key('connectionBanner'),
      liveRegion: true,
      container: true,
      child: Container(
        constraints: const BoxConstraints(minHeight: 32),
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
        color: tone.background,
        child: Row(
          children: [
            ExcludeSemantics(
              child: Icon(
                Icons.cloud_off_outlined,
                size: 16,
                color: tone.foreground,
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                context.tr('connection_offlineShort'),
                style: Theme.of(context).textTheme.bodySmall
                    ?.copyWith(color: tone.foreground),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
