import 'package:fleetora_core/fleetora_core.dart';

/// The parcel number the driver sees is the parcel's `trackingNumber`, the
/// same field and the same display as the web (`frontend/lib/tracking-number.ts`,
/// core `trackingNumberText`, OD-27): 10-digit numbers grouped 3-3-4, legacy
/// numbers such as `FL-…` unchanged. The label is the glossary term "رقم
/// التتبع" / "Tracking number" (DESIGN_SYSTEM_MOBILE.md §9).
///
/// For a sentence (dialogs, the reason sheet, messages): `label: number`,
/// with the number wrapped in Unicode LEFT-TO-RIGHT ISOLATE / POP DIRECTIONAL
/// ISOLATE so it stays left-to-right inside Arabic text. Null when the parcel
/// has no number: nothing is invented.
String? parcelNumberLine(String? trackingNumber, String Function(String) tr) {
  if (trackingNumber == null || trackingNumber.isEmpty) return null;
  return '${tr('tasks_tracking')}: ${ltrIsolate(trackingNumberText(trackingNumber))}';
}

/// LEFT-TO-RIGHT ISOLATE (U+2066) … POP DIRECTIONAL ISOLATE (U+2069).
String ltrIsolate(String text) =>
    '${String.fromCharCode(0x2066)}$text${String.fromCharCode(0x2069)}';

/// [text] followed by the parcel number line, when there is one.
String withParcelNumber(
  String text,
  String? trackingNumber,
  String Function(String) tr,
) {
  final line = parcelNumberLine(trackingNumber, tr);
  return line == null ? text : '$text $line';
}
