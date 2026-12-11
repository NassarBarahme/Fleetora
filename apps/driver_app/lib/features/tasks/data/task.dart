import 'package:fleetora_core/fleetora_core.dart';

import '../../proof/proof_rules.dart';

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
    this.proofRequirement = ProofRequirement.none,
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
      // OD-235 (additive): absent or unknown means no proof is needed.
      proofRequirement: proofRequirementOf(json['proofRequirement']),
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

  /// The proof the delivery needs (DRIVER_API_V1 §11.1).
  final ProofRequirement proofRequirement;

  /// True when the decimal string has any non-zero digit (no arithmetic).
  bool get hasAmountToCollect => amountToCollect.contains(RegExp('[1-9]'));

  /// The exact delivery pin, when both coordinates are set and valid.
  GeoPin? get pin {
    final latitude = this.latitude, longitude = this.longitude;
    if (latitude == null || longitude == null) return null;
    try {
      return GeoPin(latitude, longitude);
    } on FormatException {
      return null;
    }
  }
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

final _instant = RegExp(r'^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:?\d{2})$');

/// One delivery attempt of a parcel (DRIVER_API_V1 §3.2).
class ParcelAttempt {
  const ParcelAttempt({
    required this.outcome,
    required this.reason,
    required this.note,
    required this.createdAt,
  });

  factory ParcelAttempt.fromJson(Map<String, Object?> json) {
    final outcome = json['outcome'];
    final reason = json['reason'];
    final note = json['note'];
    final createdAt = json['createdAt'];
    if (outcome is! String ||
        outcome.isEmpty ||
        reason is! String? ||
        note is! String? ||
        createdAt is! String ||
        !_instant.hasMatch(createdAt) ||
        DateTime.tryParse(createdAt) == null) {
      throw const ApiFailure(FailureKind.invalidResponse);
    }
    return ParcelAttempt(
      outcome: outcome,
      reason: reason,
      note: note,
      createdAt: createdAt,
    );
  }

  /// `FAILED` or `DELIVERED`.
  final String outcome;
  final String? reason;
  final String? note;

  /// ISO-8601 instant; display with `formatIsoDateTime` (Asia/Hebron).
  final String createdAt;
}

/// `ParcelDetail` = Task plus parcel facts, merchant name and attempts.
class ParcelDetail {
  const ParcelDetail({
    required this.task,
    required this.pieces,
    required this.weight,
    required this.description,
    required this.instructions,
    required this.customerNotes,
    required this.merchantName,
    required this.attempts,
    this.deliveryProof,
  });

  factory ParcelDetail.fromJson(Map<String, Object?> json) {
    Never invalid() => throw const ApiFailure(FailureKind.invalidResponse);
    String? optionalText(String key) {
      final value = json[key];
      return value is String? ? value : invalid();
    }

    final pieces = json['pieces'];
    final weight = json['weight'];
    final attempts = json['attempts'];
    if (pieces is! int ||
        pieces < 1 ||
        weight is! num? ||
        attempts is! List<Object?>) {
      invalid();
    }
    return ParcelDetail(
      task: Task.fromJson(json),
      pieces: pieces,
      weight: weight?.toDouble(),
      description: optionalText('description'),
      instructions: optionalText('instructions'),
      customerNotes: optionalText('customerNotes'),
      merchantName: optionalText('merchantName'),
      attempts: [
        for (final attempt in attempts)
          ParcelAttempt.fromJson(objectJson(attempt)),
      ],
      deliveryProof: json['deliveryProof'] == null
          ? null
          : RecordedProof.fromJson(objectJson(json['deliveryProof'])),
    );
  }

  final Task task;
  final int pieces;
  final double? weight;
  final String? description;
  final String? instructions;
  final String? customerNotes;
  final String? merchantName;
  final List<ParcelAttempt> attempts;

  /// OD-235: the proof recorded with the delivery; never the photo itself.
  final RecordedProof? deliveryProof;
}

/// `deliveryProof` of DRIVER_API_V1 §11.1: name and time only.
class RecordedProof {
  const RecordedProof({
    required this.recipientName,
    required this.recordedAt,
    required this.photo,
  });

  factory RecordedProof.fromJson(Map<String, Object?> json) {
    final name = json['recipientName'];
    final recordedAt = json['recordedAt'];
    final photo = json['photo'];
    if (name is! String? ||
        recordedAt is! String ||
        !_instant.hasMatch(recordedAt) ||
        photo is! bool) {
      throw const ApiFailure(FailureKind.invalidResponse);
    }
    return RecordedProof(
      recipientName: name,
      recordedAt: recordedAt,
      photo: photo,
    );
  }

  /// Null after the retention period.
  final String? recipientName;
  final String recordedAt;
  final bool photo;
}
