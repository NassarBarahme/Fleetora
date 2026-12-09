import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

import '../features/tasks/data/task.dart';

/// The maps intent for a task's destination (OD-151). Uses the exact pin when
/// the API sent one (DRIVER_API_V1 §3.2 `latitude`/`longitude`), otherwise
/// the composed text address. Nothing is geocoded on the device, and no
/// name or phone is put in the intent. [apple] picks an Apple Maps URL
/// (iOS has no `geo:` handler); everything else gets `geo:`.
Uri navigationUri(Task task, {required bool apple}) {
  final pin = task.pin;
  final point = pin == null ? null : '${pin.latitude},${pin.longitude}';
  // Coordinates are digits, '.', '-' and ',': safe in a query as they are.
  final query = point ?? Uri.encodeComponent(task.destination);
  if (apple) {
    return Uri.parse(
      point == null
          ? 'https://maps.apple.com/?q=$query'
          : 'https://maps.apple.com/?ll=$point&q=$query',
    );
  }
  return Uri.parse('geo:${point ?? '0,0'}?q=$query');
}

/// Hands a maps intent to the phone (the app itself sends nothing). Returns
/// false when no app can open it.
final mapsLauncherProvider = Provider<Future<bool> Function(Uri uri)>(
  (ref) => (uri) async {
    try {
      return await launchUrl(uri, mode: LaunchMode.externalApplication);
    } on PlatformException {
      return false;
    }
  },
);

/// Whether this device takes the Apple Maps URL.
bool get useAppleMaps => defaultTargetPlatform == TargetPlatform.iOS;
