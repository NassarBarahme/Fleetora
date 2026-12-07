/// OD-21: dd/MM/yyyy with Latin digits in both languages; 12-hour time with
/// AM/PM (English) or ص/م (Arabic). Mirrors `frontend/lib/date-time.ts`.
///
/// Instants are shown in the device time zone ([toLocal]); the web shows
/// Asia/Hebron (OD-29). See SHARED_PACKAGE.md, known divergences.
String formatDate(DateTime value, String locale, {bool toLocal = true}) {
  final date = toLocal ? value.toLocal() : value;
  return '${_two(date.day)}/${_two(date.month)}/${date.year.toString().padLeft(4, '0')}';
}

String formatTime(DateTime value, String locale, {bool toLocal = true}) {
  final date = toLocal ? value.toLocal() : value;
  return formatClock(date.hour, date.minute, locale);
}

String formatDateTime(DateTime value, String locale, {bool toLocal = true}) =>
    '${formatDate(value, locale, toLocal: toLocal)}, ${formatTime(value, locale, toLocal: toLocal)}';

/// Formats an ISO-8601 wire value; missing or invalid values show `—`.
String formatIsoDateTime(String? value, String locale, {bool toLocal = true}) {
  final parsed = value == null ? null : DateTime.tryParse(value);
  return parsed == null
      ? '—'
      : formatDateTime(parsed, locale, toLocal: toLocal);
}

/// 12-hour clock text with Latin digits.
String formatClock(int hour, int minute, String locale) {
  final arabic = locale.startsWith('ar');
  final period = hour < 12 ? (arabic ? 'ص' : 'AM') : (arabic ? 'م' : 'PM');
  return '${hour % 12 == 0 ? 12 : hour % 12}:${_two(minute)} $period';
}

String _two(int value) => value.toString().padLeft(2, '0');
