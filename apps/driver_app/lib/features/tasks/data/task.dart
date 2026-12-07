import 'package:fleetora_core/fleetora_core.dart';

/// Task statuses the driver list can hold (DRIVER_API_V1 §3.2).
enum TaskStatus {
  assigned('ASSIGNED'),
  outForDelivery('OUT_FOR_DELIVERY'),
  failedDelivery('FAILED_DELIVERY');

  const TaskStatus(this.wire);
  final String wire;
}

final _decimal = RegExp(r'^-?\d+(\.\d+)?$');

/// `Task` of DRIVER_API_V1 §3.2. Parsed strictly; money stays a decimal string.
class Task {
  const Task({
    required this.parcelId,
    required this.kind,
    required this.trackingNumber,
    required this.status,
    required this.priority,
    required this.recipientName,
    required this.recipientPhone,
    required this.secondaryPhone,
    required this.destination,
    required this.destinationLocality,
    required this.destinationArea,
    required this.destinationLandmark,
    required this.latitude,
    required this.longitude,
    required this.amountToCollect,
    required this.currency,
    required this.attemptCount,
    required this.scheduledAt,
    required this.revision,
  });

  factory Task.fromJson(Map<String, Object?> json) {
    Never invalid() => throw const ApiFailure(FailureKind.invalidResponse);
    String text(String key) {
      final value = json[key];
      return value is String && value.isNotEmpty ? value : invalid();
    }

    String? optionalText(String key) {
      final value = json[key];
      return value == null || value is String ? value as String? : invalid();
    }

    double? coordinate(String key) {
      final value = json[key];
      return value == null || value is num
          ? (value as num?)?.toDouble()
          : invalid();
    }

    int integer(String key) {
      final value = json[key];
      return value is int && value >= 0 ? value : invalid();
    }

    final amount = text('amountToCollect');
    final currency = text('currency');
    if (!_decimal.hasMatch(amount) ||
        !currencyPrecision.containsKey(currency)) {
      invalid();
    }
    return Task(
      parcelId: text('parcelId'),
      // Phase 5 may add kinds (OD-115); keep the value as sent.
      kind: text('kind'),
      trackingNumber: optionalText('trackingNumber'),
      status: text('status'),
      priority: text('priority'),
      recipientName: optionalText('recipientName'),
      recipientPhone: optionalText('recipientPhone'),
      secondaryPhone: optionalText('secondaryPhone'),
      destination: text('destination'),
      destinationLocality: optionalText('destinationLocality'),
      destinationArea: optionalText('destinationArea'),
      destinationLandmark: optionalText('destinationLandmark'),
      latitude: coordinate('latitude'),
      longitude: coordinate('longitude'),
      amountToCollect: amount,
      currency: currency,
      attemptCount: integer('attemptCount'),
      scheduledAt: optionalText('scheduledAt'),
      revision: integer('revision'),
    );
  }

  final String parcelId;
  final String kind;
  final String? trackingNumber;
  final String status;
  final String priority;
  final String? recipientName;
  final String? recipientPhone;
  final String? secondaryPhone;
  final String destination;
  final String? destinationLocality;
  final String? destinationArea;
  final String? destinationLandmark;
  final double? latitude;
  final double? longitude;

  /// Server decimal string; display with [formatMoney], never parse to a double.
  final String amountToCollect;
  final String currency;
  final int attemptCount;
  final String? scheduledAt;

  /// Sent back on every parcel write (DRIVER_API_V1 §1).
  final int revision;

  /// True when the decimal string has any non-zero digit (no arithmetic).
  bool get hasAmountToCollect => amountToCollect.contains(RegExp('[1-9]'));
}

/// `{ items, total, page, pageSize }` (DRIVER_API_V1 §1).
class TaskPage {
  const TaskPage({
    required this.items,
    required this.total,
    required this.page,
    required this.pageSize,
  });

  factory TaskPage.fromJson(Map<String, Object?> json) {
    final items = json['items'];
    final total = json['total'];
    final page = json['page'];
    final pageSize = json['pageSize'];
    if (items is! List<Object?> ||
        total is! int ||
        page is! int ||
        pageSize is! int) {
      throw const ApiFailure(FailureKind.invalidResponse);
    }
    return TaskPage(
      items: [for (final item in items) Task.fromJson(objectJson(item))],
      total: total,
      page: page,
      pageSize: pageSize,
    );
  }

  final List<Task> items;
  final int total;
  final int page;
  final int pageSize;
}
