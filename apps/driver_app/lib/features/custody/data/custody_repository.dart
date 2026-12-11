import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/session/driver_session.dart';
import '../../tasks/data/mock_tasks.dart';
import '../../tasks/data/tasks_repository.dart';
import '../tracking_input.dart';

/// A parcel waiting for this driver's receipt confirmation (DRIVER_API_V1
/// §10.1). Parsed strictly; the server already left out phone, street,
/// coordinates, money and merchant.
class PendingParcel {
  const PendingParcel({
    required this.parcelId,
    required this.trackingNumber,
    required this.status,
    required this.priority,
    required this.recipientName,
    required this.destinationLocality,
    required this.destinationArea,
    required this.pieces,
    required this.revision,
  });

  factory PendingParcel.fromJson(Map<String, Object?> json) {
    Never invalid() => throw const ApiFailure(FailureKind.invalidResponse);
    String text(String key) {
      final value = json[key];
      return value is String && value.isNotEmpty ? value : invalid();
    }

    String? optionalText(String key) {
      final value = json[key];
      return value == null || value is String ? value as String? : invalid();
    }

    int integer(String key) {
      final value = json[key];
      return value is int && value >= 0 ? value : invalid();
    }

    return PendingParcel(
      parcelId: text('parcelId'),
      trackingNumber: optionalText('trackingNumber'),
      status: text('status'),
      priority: text('priority'),
      recipientName: optionalText('recipientName'),
      destinationLocality: optionalText('destinationLocality'),
      destinationArea: optionalText('destinationArea'),
      pieces: integer('pieces'),
      revision: integer('revision'),
    );
  }

  final String parcelId;
  final String? trackingNumber;
  final String status;
  final String priority;
  final String? recipientName;
  final String? destinationLocality;
  final String? destinationArea;
  final int pieces;
  final int revision;

  /// [trackingKey] of the stored number, or null without one.
  String? get key =>
      trackingNumber == null ? null : trackingKey(trackingNumber!);
}

/// The first page of the pending list and the server's total.
class PendingCustody {
  const PendingCustody({required this.items, required this.total});
  factory PendingCustody.fromJson(Map<String, Object?> json) {
    final items = json['items'];
    final total = json['total'];
    if (items is! List || total is! int || total < 0) {
      throw const ApiFailure(FailureKind.invalidResponse);
    }
    return PendingCustody(
      items: [
        for (final item in items) PendingParcel.fromJson(objectJson(item)),
      ],
      total: total,
    );
  }
  final List<PendingParcel> items;
  final int total;

  /// The pending parcel with this tracking number, if it is in the page.
  PendingParcel? byKey(String key) {
    for (final item in items) {
      if (item.key == key) return item;
    }
    return null;
  }

  bool containsParcel(String parcelId) =>
      items.any((item) => item.parcelId == parcelId);
}

/// The per-item results of DRIVER_API_V1 §10.3 / §10.4.
enum CustodyResult {
  confirmed('CONFIRMED'),
  alreadyConfirmed('ALREADY_CONFIRMED'),
  notFoundOrNotYours('NOT_FOUND_OR_NOT_YOURS'),
  invalidNumber('INVALID_NUMBER'),
  notReady('NOT_READY'),
  revisionConflict('REVISION_CONFLICT');

  const CustodyResult(this.wire);
  final String wire;

  /// The driver holds the parcel now.
  bool get held => this == confirmed || this == alreadyConfirmed;

  static CustodyResult? of(Object? wire) {
    for (final value in values) {
      if (value.wire == wire) return value;
    }
    return null;
  }
}

class CustodyItemResult {
  const CustodyItemResult({
    required this.trackingNumber,
    required this.result,
    required this.parcelId,
    required this.revision,
  });
  factory CustodyItemResult.fromJson(Map<String, Object?> json) {
    final number = json['trackingNumber'];
    final result = CustodyResult.of(json['result']);
    final parcelId = json['parcelId'];
    final revision = json['revision'];
    if (number is! String ||
        result == null ||
        (parcelId != null && parcelId is! String) ||
        (revision != null && revision is! int)) {
      throw const ApiFailure(FailureKind.invalidResponse);
    }
    return CustodyItemResult(
      trackingNumber: number,
      result: result,
      parcelId: parcelId as String?,
      revision: revision as int?,
    );
  }
  final String trackingNumber;
  final CustodyResult result;
  final String? parcelId;
  final int? revision;
}

/// One number to confirm: the [trackingKey] and, for a listed parcel, the
/// revision the driver saw (a stale one is REVISION_CONFLICT).
class CustodyRequestItem {
  const CustodyRequestItem(this.trackingNumber, {this.revision});
  final String trackingNumber;
  final int? revision;
}

/// DRIVER_API_V1 §10.4: at most this many items per request.
const custodyBatchMax = 25;

/// The pending list and the batch confirmation (DRIVER_API_V1 §10).
abstract interface class CustodyRepository {
  Future<PendingCustody> pending({int pageSize = 100});

  /// One result per item, in order. Longer lists are sent in requests of
  /// [custodyBatchMax]; [source] is the ScanSource wire value.
  Future<List<CustodyItemResult>> confirm(
    List<CustodyRequestItem> items, {
    required String source,
  });
}

class ApiCustodyRepository implements CustodyRepository {
  ApiCustodyRepository(this._client);
  final ApiClient _client;

  @override
  Future<PendingCustody> pending({int pageSize = 100}) async =>
      PendingCustody.fromJson(
        objectJson(
          await _client.request(
            '/driver/custody/pending',
            query: {'page': 1, 'pageSize': pageSize},
          ),
        ),
      );

  @override
  Future<List<CustodyItemResult>> confirm(
    List<CustodyRequestItem> items, {
    required String source,
  }) async {
    final results = <CustodyItemResult>[];
    for (var start = 0; start < items.length; start += custodyBatchMax) {
      final chunk = items.skip(start).take(custodyBatchMax);
      final body = objectJson(
        await _client.request(
          '/driver/custody/confirm-batch',
          method: 'POST',
          data: {
            'items': [
              for (final item in chunk)
                {
                  'trackingNumber': item.trackingNumber,
                  'revision': ?item.revision,
                },
            ],
            'source': source,
          },
        ),
      );
      final list = body['results'];
      if (list is! List || list.length != chunk.length) {
        throw const ApiFailure(FailureKind.invalidResponse);
      }
      results.addAll([
        for (final item in list) CustodyItemResult.fromJson(objectJson(item)),
      ]);
    }
    return results;
  }
}

/// Sample data like the server (never in release builds): the sample
/// ASSIGNED parcels wait for receipt until confirmed in memory.
class MockCustodyRepository implements CustodyRepository {
  final Set<String> _held = {};
  late final List<Map<String, Object?>> _parcels = [
    for (final parcel in mockParcelsInServerOrder())
      if (parcel['status'] == 'ASSIGNED') parcel,
  ];

  Map<String, Object?> _pendingJson(Map<String, Object?> parcel) => {
    for (final key in const [
      'parcelId',
      'trackingNumber',
      'status',
      'priority',
      'recipientName',
      'destinationLocality',
      'destinationArea',
      'revision',
    ])
      key: parcel[key],
    'pieces': parcel['pieces'] ?? 1,
  };

  @override
  Future<PendingCustody> pending({int pageSize = 100}) async {
    final open = [
      for (final parcel in _parcels)
        if (!_held.contains(parcel['parcelId'])) _pendingJson(parcel),
    ];
    return PendingCustody.fromJson({
      'items': open.take(pageSize).toList(),
      'total': open.length,
    });
  }

  @override
  Future<List<CustodyItemResult>> confirm(
    List<CustodyRequestItem> items, {
    required String source,
  }) async => [for (final item in items) _confirmOne(item)];

  CustodyItemResult _confirmOne(CustodyRequestItem item) {
    final check = checkTrackingInput(item.trackingNumber);
    CustodyItemResult miss(CustodyResult result) => CustodyItemResult(
      trackingNumber: item.trackingNumber,
      result: result,
      parcelId: null,
      revision: null,
    );
    if (check.state != TrackingInputState.valid) {
      return miss(CustodyResult.invalidNumber);
    }
    for (final parcel in _parcels) {
      final number = parcel['trackingNumber'] as String?;
      if (number == null || trackingKey(number) != check.key) continue;
      final id = parcel['parcelId']! as String;
      final held = !_held.add(id);
      return CustodyItemResult(
        trackingNumber: number,
        result: held ? CustodyResult.alreadyConfirmed : CustodyResult.confirmed,
        parcelId: id,
        revision: parcel['revision'] as int?,
      );
    }
    return miss(CustodyResult.notFoundOrNotYours);
  }
}

final custodyRepositoryProvider = Provider<CustodyRepository>(
  (ref) => switch (ref.watch(tasksSourceProvider)) {
    TasksSource.mock when !kReleaseMode => MockCustodyRepository(),
    TasksSource.api => ApiCustodyRepository(ref.watch(clientProvider)),
    _ => throw StateError('DRIVER_TASKS_SOURCE is not valid'),
  },
);
