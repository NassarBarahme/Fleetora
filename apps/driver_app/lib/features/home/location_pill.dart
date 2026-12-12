import 'dart:async';

import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/localization/copy.dart';
import '../location/sharing_card.dart';
import '../location/sharing_controller.dart';
import '../tasks/data/tasks_repository.dart';

/// The location state at the end of the Home header (owner redesign task):
/// a 32dp pill on navy with a dot and "مباشر" while sharing (soft green dot),
/// "متوقف" while off (grey dot), and a small cloud-off icon when points
/// cannot reach the server. The touch target is 48dp. Tapping it opens a
/// bottom sheet with the full sentence, who sees the location and the
/// existing consent, start and stop ([SharingCard]). Hidden with sample data.
class LocationPill extends ConsumerWidget {
  const LocationPill({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    if (ref.watch(tasksSourceProvider) != TasksSource.api) {
      return const SizedBox.shrink();
    }
    final status = ref.watch(sharingProvider);
    final on = status.sharing || status.phase == SharingPhase.stopping;
    final unknown = status.phase == SharingPhase.unknown;
    final lost = status.messageKey == 'sharing_connectionLost';
    final state = context.tr(
      on
          ? 'home_locationLive'
          : unknown
          ? 'home_locationUnknown'
          : 'home_locationOff',
    );
    final spoken = [
      context.tr('home_locationLabel').replaceAll('STATE', state),
      if (lost) context.tr('home_locationLost'),
    ].join('. ');
    final text = Theme.of(context).textTheme;
    return Semantics(
      button: true,
      liveRegion: true,
      label: spoken,
      hint: context.tr('home_locationHint'),
      onTap: () => unawaited(showLocationSheet(context)),
      excludeSemantics: true,
      child: InkWell(
        key: const Key('home.location'),
        borderRadius: BorderRadius.circular(24),
        onTap: () => unawaited(showLocationSheet(context)),
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 48, minWidth: 48),
          child: Center(
            widthFactor: 1,
            child: Container(
              constraints: const BoxConstraints(minHeight: 32),
              padding: const EdgeInsetsDirectional.fromSTEB(10, 4, 12, 4),
              decoration: BoxDecoration(
                color: FleetoraColors.navyHover,
                border: Border.all(color: FleetoraColors.navyBorder),
                borderRadius: BorderRadius.circular(16),
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  if (lost) ...[
                    const Icon(
                      Icons.cloud_off_outlined,
                      key: Key('home.location.lost'),
                      size: 16,
                      color: FleetoraColors.navyMuted,
                    ),
                    const SizedBox(width: 6),
                  ],
                  Container(
                    key: Key(on ? 'home.location.on' : 'home.location.off'),
                    width: 8,
                    height: 8,
                    decoration: BoxDecoration(
                      color: on
                          ? FleetoraColors.success.border
                          : FleetoraColors.navyMuted,
                      shape: BoxShape.circle,
                    ),
                  ),
                  const SizedBox(width: 6),
                  Text(
                    state,
                    style: text.labelMedium?.copyWith(
                      color: FleetoraColors.surface,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// The sheet behind the pill: the sharing state in full and its control.
Future<void> showLocationSheet(BuildContext context) => showModalBottomSheet(
  context: context,
  isScrollControlled: true,
  showDragHandle: true,
  backgroundColor: FleetoraColors.surface,
  shape: const RoundedRectangleBorder(
    borderRadius: BorderRadius.vertical(
      top: Radius.circular(FleetoraRadius.card),
    ),
  ),
  builder: (context) => SafeArea(
    child: SingleChildScrollView(
      key: const Key('home.locationSheet'),
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
      child: const SharingCard(bare: true),
    ),
  ),
);
