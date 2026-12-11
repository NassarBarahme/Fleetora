import 'package:fleetora_core/fleetora_core.dart';

/// The outcomes the history lists (DRIVER_API_V1 §9.1).
enum HistoryStatus {
  delivered('DELIVERED'),
  failed('FAILED_DELIVERY');

  const HistoryStatus(this.wire);
  final String wire;
}

final _decimal = RegExp(r'^-?\d+(\.\d+)?$');
final _calendarDate = RegExp(r'^\d{4}-\d{2}-\d{2}$');

Never _invalid() => throw const ApiFailure(FailureKind.invalidResponse);

String _text(Map<String, Object?> json, String key) {
  final value = json[key];
  return value is String && value.isNotEmpty ? value : _invalid();
}

String? _optionalText(Map<String, Object?> json, String key) {
  final value = json[key];
  return value == null || value is String ? value as String? : _invalid();
}

String _money(Map<String, Object?> json, String key) {
  final value = _text(json, key);
  return _decimal.hasMatch(value) ? value : _invalid();
}

int _count(Map<String, Object?> json, String key) {
  final value = json[key];
  return value is int && value >= 0 ? value : _invalid();
}

/// One `HistoryItem` (DRIVER_API_V1 §9.1). Minimized by the server: no
/// phone, street, landmark or coordinates ever arrive here (OD-169), so the
/// read-only details cannot show them. Money stays the server's strings.
class HistoryItem {
  const HistoryItem({
    required this.id,
    required this.parcelId,
    required this.trackingNumber,
    required this.status,
    required this.finalizedAt,
    required this.recipientName,
    required this.destinationLocality,
    required this.destinationArea,
    required this.amountToCollect,
    required this.currency,
    required this.collectedAmount,
    required this.collectionMethod,
    required this.failureReason,
  });

  factory HistoryItem.fromJson(Map<String, Object?> json) {
    final status = _text(json, 'status');
    final finalizedAt = DateTime.tryParse(_text(json, 'finalizedAt'));
    final collected = _optionalText(json, 'collectedAmount');
    return HistoryItem(
      id: _text(json, 'id'),
      parcelId: _text(json, 'parcelId'),
      trackingNumber: _optionalText(json, 'trackingNumber'),
      status: HistoryStatus.values.firstWhere(
        (value) => value.wire == status,
        orElse: _invalid,
      ),
      finalizedAt: finalizedAt?.isUtc == true ? finalizedAt! : _invalid(),
      recipientName: _optionalText(json, 'recipientName'),
      destinationLocality: _optionalText(json, 'destinationLocality'),
      destinationArea: _optionalText(json, 'destinationArea'),
      amountToCollect: _money(json, 'amountToCollect'),
      currency: _text(json, 'currency'),
      collectedAmount: collected == null || _decimal.hasMatch(collected)
          ? collected
          : _invalid(),
      collectionMethod: _optionalText(json, 'collectionMethod'),
      failureReason: _optionalText(json, 'failureReason'),
    );
  }

  /// The history entry (one recorded outcome); a parcel can have several.
  final String id;
  final String parcelId;
  final String? trackingNumber;
  final HistoryStatus status;
  final DateTime finalizedAt;
  final String? recipientName;
  final String? destinationLocality;
  final String? destinationArea;
  final String amountToCollect;
  final String currency;

  /// Set only when this driver recorded the collection of this delivery.
  final String? collectedAmount;
  final String? collectionMethod;

  /// OD-120 code, only for a failed entry.
  final String? failureReason;

  /// A parcel with an amount to collect (any non-zero digit, never parsed).
  bool get isCod => amountToCollect.contains(RegExp('[1-9]'));
}

/// Server counts for the current range and search (DRIVER_API_V1 §9.1).
class HistoryTotals {
  const HistoryTotals({
    required this.all,
    required this.delivered,
    required this.failed,
  });
  final int all;
  final int delivered;
  final int failed;

  int of(HistoryStatus? status) => switch (status) {
    null => all,
    HistoryStatus.delivered => delivered,
    HistoryStatus.failed => failed,
  };
}

class HistoryResultPage {
  const HistoryResultPage({
    required this.items,
    required this.total,
    required this.totals,
    required this.from,
    required this.to,
  });

  factory HistoryResultPage.fromJson(Map<String, Object?> json) {
    final items = json['items'];
    final totals = json['totals'];
    if (items is! List || totals is! Map<String, Object?>) _invalid();
    String date(String key) {
      final value = _text(json, key);
      return _calendarDate.hasMatch(value) ? value : _invalid();
    }

    return HistoryResultPage(
      items: [for (final item in items) HistoryItem.fromJson(objectJson(item))],
      total: _count(json, 'total'),
      totals: HistoryTotals(
        all: _count(totals, 'all'),
        delivered: _count(totals, 'delivered'),
        failed: _count(totals, 'failed'),
      ),
      from: date('from'),
      to: date('to'),
    );
  }

  final List<HistoryItem> items;
  final int total;
  final HistoryTotals totals;
  final String from;
  final String to;
}

/// `GET /driver/summary/day` (DRIVER_API_V1 §9.3). Amounts are the
/// server's decimal strings in the company currency; never added here.
class DaySummary {
  const DaySummary({
    required this.date,
    required this.assigned,
    required this.outForDelivery,
    required this.deliveredToday,
    required this.failedToday,
    required this.currency,
    required this.expectedOpen,
    required this.collectedToday,
    required this.codDeliveriesToday,
  });

  factory DaySummary.fromJson(Map<String, Object?> json) {
    final cod = json['cod'];
    if (cod is! Map<String, Object?>) _invalid();
    final date = _text(json, 'date');
    return DaySummary(
      date: _calendarDate.hasMatch(date) ? date : _invalid(),
      assigned: _count(json, 'assigned'),
      outForDelivery: _count(json, 'outForDelivery'),
      deliveredToday: _count(json, 'deliveredToday'),
      failedToday: _count(json, 'failedToday'),
      currency: _text(cod, 'currency'),
      expectedOpen: _money(cod, 'expectedOpen'),
      collectedToday: _money(cod, 'collectedToday'),
      codDeliveriesToday: _count(cod, 'codDeliveriesToday'),
    );
  }

  final String date;
  final int assigned;
  final int outForDelivery;
  final int deliveredToday;
  final int failedToday;
  final String currency;
  final String expectedOpen;
  final String collectedToday;
  final int codDeliveriesToday;
}
