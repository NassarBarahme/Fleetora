import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/localization/copy.dart';
import '../../core/maps_launcher.dart';
import '../../core/whatsapp.dart';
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

/// "فتح في Waze" (owner redesign task): the pin when the API sent one, else
/// the text address; no name or phone in the link, nothing geocoded here.
Uri wazeUri(Task task) {
  final pin = task.pin;
  return pin == null
      ? Uri.parse(
          'https://waze.com/ul?q=${Uri.encodeComponent(task.destination)}'
          '&navigate=yes',
        )
      : Uri.parse(
          'https://waze.com/ul?ll=${pin.latitude},${pin.longitude}'
          '&navigate=yes',
        );
}

Future<void> openInWaze(BuildContext context, WidgetRef ref, Task task) async {
  final opened = await ref.read(mapsLauncherProvider)(wazeUri(task));
  if (!opened && context.mounted) _warn(context, 'details_mapsFailed');
}

/// The WhatsApp chat with [phone] (see [whatsAppUri]); hidden by the caller
/// when the number is not a recognized mobile. Only hands a link to the
/// phone, like Call (OD-151).
Future<void> openWhatsApp(
  BuildContext context,
  WidgetRef ref,
  String phone,
) async {
  final uri = whatsAppUri(phone);
  if (uri == null) return;
  final opened = await ref.read(mapsLauncherProvider)(uri);
  if (!opened && context.mounted) _warn(context, 'details_whatsAppFailed');
}

/// The WhatsApp button shows only for a live task with a recognized mobile.
bool canWhatsApp(Task task) =>
    isActiveTask(task) && whatsAppUri(task.recipientPhone) != null;

/// "locality · area" for rows (each part in its own direction); the street
/// line when neither is known.
String taskPlaceLine(Task task) {
  final parts = [
    for (final part in [task.destinationLocality, task.destinationArea])
      if ((part?.trim() ?? '').isNotEmpty) part!.trim(),
  ];
  if (parts.isEmpty) {
    final street = task.destination.trim();
    return street.isEmpty ? '—' : street;
  }
  return parts
      .map(
        (part) =>
            '${String.fromCharCode(0x2068)}$part${String.fromCharCode(0x2069)}',
      )
      .join(' · ');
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
