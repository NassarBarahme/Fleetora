import 'package:fleetora_core/fleetora_core.dart';

/// Day headers of the History list (OD-175), with the OD-21 heading rule
/// (owner clarification 2026-11-30): "اليوم · 11/12" / "Today · 11/12",
/// "أمس · 10/12" / "Yesterday · 10/12", older days dd/MM/yyyy. Days are
/// Asia/Hebron calendar dates (OD-124), never the phone's zone.
String historyDayHeader({
  required String day,
  required String today,
  required String todayLabel,
  required String yesterdayLabel,
}) {
  final shortDate = '${day.substring(8, 10)}/${day.substring(5, 7)}';
  if (day == today) return todayLabel.replaceAll('DATE', shortDate);
  if (day == addCalendarDays(today, -1)) {
    return yesterdayLabel.replaceAll('DATE', shortDate);
  }
  return formatIsoDate(day, 'en');
}

/// Entries in server order with a header before each new business day.
sealed class HistoryRow<T> {
  const HistoryRow();
}

class HistoryDayRow<T> extends HistoryRow<T> {
  const HistoryDayRow(this.day);
  final String day;
}

class HistoryEntryRow<T> extends HistoryRow<T> {
  const HistoryEntryRow(this.entry);
  final T entry;
}

/// Groups [entries] (already newest first from the server) under their
/// business day; the order is never changed.
List<HistoryRow<T>> groupByBusinessDay<T>(
  List<T> entries,
  DateTime Function(T entry) instantOf,
) {
  final rows = <HistoryRow<T>>[];
  String? current;
  for (final entry in entries) {
    final day = businessDateOf(instantOf(entry));
    if (day != current) {
      rows.add(HistoryDayRow<T>(day));
      current = day;
    }
    rows.add(HistoryEntryRow<T>(entry));
  }
  return rows;
}
