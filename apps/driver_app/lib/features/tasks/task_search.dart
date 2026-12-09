import 'package:fleetora_core/fleetora_core.dart';

import 'data/task.dart';

/// Text folded for matching (OD-154): lower case, Arabic-Indic and Persian
/// digits as Latin, Arabic letter variants unified (alef/hamza forms, alef
/// maqsura, taa marbuta, hamza on waw/yaa) and tashkeel and tatweel removed,
/// whitespace collapsed. Display text is never changed.
String normalizeForSearch(String text) {
  final out = StringBuffer();
  for (final rune in text.toLowerCase().runes) {
    // Tashkeel (fathatan..sukun), superscript alef, tatweel: dropped.
    if ((rune >= 0x064B && rune <= 0x0652) ||
        rune == 0x0670 ||
        rune == 0x0640) {
      continue;
    }
    if (rune >= 0x0660 && rune <= 0x0669) {
      out.writeCharCode(0x30 + rune - 0x0660);
    } else if (rune >= 0x06F0 && rune <= 0x06F9) {
      out.writeCharCode(0x30 + rune - 0x06F0);
    } else {
      out.writeCharCode(switch (rune) {
        0x0623 || 0x0625 || 0x0622 || 0x0671 => 0x0627, // أ إ آ ٱ → ا
        0x0649 => 0x064A, // ى → ي
        0x0629 => 0x0647, // ة → ه
        0x0624 => 0x0648, // ؤ → و
        0x0626 => 0x064A, // ئ → ي
        _ => rune,
      });
    }
  }
  return out.toString().trim().replaceAll(RegExp(r'\s+'), ' ');
}

String _digits(String text) => text.replaceAll(RegExp('[^0-9]'), '');

/// Whether [task] matches [query] on tracking number, recipient name, phones
/// and address. Every word of the query must appear somewhere (partial words,
/// any order). A query of digits (with spaces, `+` or `-`) is also matched as
/// one number against the tracking number and the phones, in E.164 and in
/// the national form, so "059 912" and "+970599…" both find a phone.
bool matchesTask(Task task, String query) {
  final normalized = normalizeForSearch(query);
  if (normalized.isEmpty) return true;
  final tracking = task.trackingNumber ?? '';
  final phones = [
    for (final phone in [task.recipientPhone, task.secondaryPhone])
      if (phone != null) ...[phone, formatPhoneDisplay(phone)],
  ];
  final text = normalizeForSearch(
    [
      tracking,
      task.recipientName ?? '',
      task.destination,
      task.destinationLocality ?? '',
      task.destinationArea ?? '',
      task.destinationLandmark ?? '',
      ...phones,
    ].join('\n'),
  );
  final numbers = [
    _digits(tracking),
    for (final phone in phones) _digits(phone),
  ];
  if (RegExp(r'^[0-9 +\-]+$').hasMatch(normalized)) {
    final digits = _digits(normalized);
    if (digits.isNotEmpty && numbers.any((n) => n.contains(digits))) {
      return true;
    }
  }
  return normalized
      .split(' ')
      .every(
        (word) =>
            text.contains(word) ||
            (_digits(word) == word && numbers.any((n) => n.contains(word))),
      );
}
