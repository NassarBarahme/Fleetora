import 'package:timezone/data/latest.dart' as tz_data;
import 'package:timezone/timezone.dart' as tz;

/// OD-21 with the owner decision of 2026-12-07: every date and time shows in
/// Asia/Hebron (OD-29) from the bundled tz database, never the device zone.
/// dd/MM/yyyy with Latin digits; 12-hour clock with AM/PM (English) or ص/م
/// (Arabic). Mirrors `frontend/lib/date-time.ts`.
const businessTimeZone = 'Asia/Hebron';

final tz.Location _hebron = () {
  tz_data.initializeTimeZones();
  return tz.getLocation(businessTimeZone);
}();

tz.TZDateTime _wall(DateTime instant) => tz.TZDateTime.from(instant, _hebron);

/// The Asia/Hebron calendar date of [instant] as `yyyy-MM-dd` (OD-29), the
/// form the Fleetora API uses for business dates. DST-aware; never the
/// device zone.
String businessDateOf(DateTime instant) {
  final wall = _wall(instant);
  return '${wall.year.toString().padLeft(4, '0')}-${_two(wall.month)}-${_two(wall.day)}';
}

/// [date] (`yyyy-MM-dd`) moved by whole calendar [days]; calendar arithmetic
/// only, so it is the same on every phone and across DST changes.
String addCalendarDays(String date, int days) {
  final match = _calendarOnly.firstMatch(date);
  if (match == null) throw FormatException('Not a calendar date', date);
  final moved = DateTime.utc(
    int.parse(match[1]!),
    int.parse(match[2]!),
    int.parse(match[3]!) + days,
  );
  return '${moved.year.toString().padLeft(4, '0')}-${_two(moved.month)}-${_two(moved.day)}';
}

String formatDate(DateTime instant, String locale) {
  final wall = _wall(instant);
  return _calendar(wall.year, wall.month, wall.day);
}

String formatTime(DateTime instant, String locale) {
  final wall = _wall(instant);
  return formatClock(wall.hour, wall.minute, locale);
}

String formatDateTime(DateTime instant, String locale) =>
    '${formatDate(instant, locale)}, ${formatTime(instant, locale)}';

final _calendarOnly = RegExp(r'^(\d{4})-(\d{2})-(\d{2})$');
final _instant = RegExp(r'^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:?\d{2})$');

/// Formats an ISO-8601 instant (with `Z` or an offset). Calendar-only,
/// zone-less, missing or invalid values show `—`.
String formatIsoDateTime(String? value, String locale) {
  final parsed = value != null && _instant.hasMatch(value)
      ? DateTime.tryParse(value)
      : null;
  return parsed == null ? '—' : formatDateTime(parsed, locale);
}

/// A calendar date (`yyyy-MM-dd`, never shifted) or the Hebron date of an
/// ISO-8601 instant. Impossible dates show `—`.
String formatIsoDate(String? value, String locale) {
  if (value == null) return '—';
  final calendar = _calendarOnly.firstMatch(value);
  if (calendar != null) {
    final year = int.parse(calendar[1]!),
        month = int.parse(calendar[2]!),
        day = int.parse(calendar[3]!);
    final check = DateTime.utc(year, month, day);
    return check.year == year && check.month == month && check.day == day
        ? _calendar(year, month, day)
        : '—';
  }
  final parsed = _instant.hasMatch(value) ? DateTime.tryParse(value) : null;
  return parsed == null ? '—' : formatDate(parsed, locale);
}

/// 12-hour clock text with Latin digits.
String formatClock(int hour, int minute, String locale) {
  final arabic = locale.startsWith('ar');
  final period = hour < 12 ? (arabic ? 'ص' : 'AM') : (arabic ? 'م' : 'PM');
  return '${hour % 12 == 0 ? 12 : hour % 12}:${_two(minute)} $period';
}

String _calendar(int year, int month, int day) =>
    '${_two(day)}/${_two(month)}/${year.toString().padLeft(4, '0')}';

String _two(int value) => value.toString().padLeft(2, '0');
