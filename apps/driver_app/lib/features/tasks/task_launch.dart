import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/localization/copy.dart';
import '../../core/maps_launcher.dart';
import '../../core/phone_launcher.dart';
import 'data/task.dart';

/// Call recipient and Open in maps (OD-151), shared by the task card and Task
/// details. They only hand an intent to the phone: nothing is sent to a
/// server and nothing is written, so a suspended driver (OD-118) keeps them.

/// The parcel is still the driver's to deliver (DRIVER_API_V1 §3.2
/// statuses); a delivered or closed parcel offers no call and no route.
bool isActiveTask(Task task) =>
    TaskStatus.values.any((status) => status.wire == task.status);

bool canCallRecipient(Task task) =>
    isActiveTask(task) && (task.recipientPhone?.isNotEmpty ?? false);

/// A pin or a text address to search for.
bool canNavigate(Task task) =>
    isActiveTask(task) &&
    (task.pin != null || task.destination.trim().isNotEmpty);

Future<void> callRecipient(
  BuildContext context,
  WidgetRef ref,
  String e164,
) async {
  final opened = await ref.read(phoneLauncherProvider)(e164);
  if (!opened && context.mounted) _warn(context, 'details_callFailed');
}

Future<void> openInMaps(BuildContext context, WidgetRef ref, Task task) async {
  final uri = navigationUri(task, apple: useAppleMaps);
  final opened = await ref.read(mapsLauncherProvider)(uri);
  if (!opened && context.mounted) _warn(context, 'details_mapsFailed');
}

void _warn(BuildContext context, String key) => showToast(
  context,
  message: context.tr(key),
  dismissLabel: context.tr('close'),
  tone: StatusTone.warning,
);

/// The card's address line in a fixed order: locality, area, the street
/// line, then the landmark. A locality or area already written in the street
/// line is not repeated. Each part keeps its own direction (isolates), so an
/// Arabic and a Latin part never swap places.
String taskAddressLine(Task task) {
  final street = task.destination.trim();
  final parts = <String>[];
  for (final (part, inStreetLine) in [
    (task.destinationLocality, true),
    (task.destinationArea, true),
    (task.destination, false),
    (task.destinationLandmark, false),
  ]) {
    final value = part?.trim() ?? '';
    if (value.isEmpty || parts.contains(value)) continue;
    if (inStreetLine && street.contains(value)) continue;
    parts.add(value);
  }
  return parts
      .map(
        (part) =>
            '${String.fromCharCode(0x2068)}$part${String.fromCharCode(0x2069)}',
      )
      .join(' · ');
}
