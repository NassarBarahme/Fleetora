import 'package:dio/dio.dart' show CancelToken;
import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart' show StringCharacters;
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/session/driver_session.dart';
import '../task_search.dart';
import 'mock_tasks.dart';
import 'task.dart';

/// The driver's assigned tasks and parcels (DRIVER_API_V1 §3.2).
///
/// The order of [listTasks] is the server's (OD-136); callers never re-sort.
abstract interface class TasksRepository {
  /// [query] is the v1.1 server search (DRIVER_API_V1 §9.2, OD-176): sent
  /// as `q` only when set (2..64 characters after trimming). [cancelToken]
  /// stops a superseded read; its result is ignored.
  Future<TaskPage> listTasks({
    TaskStatus? status,
    int page = 1,
    int pageSize = 25,
    String? query,
    CancelToken? cancelToken,
  });

  /// 404 `PARCEL_NOT_FOUND` when the parcel is not assigned to this driver.
  Future<ParcelDetail> parcel(String id);

  /// DRIVER_API_V1 §3.3. Each write sends the parcel's current [revision] and
  /// returns the updated ParcelDetail. Never replayed automatically.
  Future<ParcelDetail> startDelivery(String id, {required int revision});

  /// [proof] is sent only when the parcel needs one (DRIVER_API_V1 §11.3).
  Future<ParcelDetail> delivered(
    String id, {
    required int revision,
    String? note,
    CodCollection? collection,
    DeliveryProofInput? proof,
  });
  Future<ParcelDetail> failed(
    String id, {
    required int revision,
    required String reason,
    String? note,
  });
}

/// The failed-delivery reasons of DRIVER_API_V1 §6 (OD-120), in contract order.
const failureReasons = [
  'CUSTOMER_UNREACHABLE',
  'CUSTOMER_NOT_AVAILABLE',
  'CUSTOMER_REFUSED',
  'CUSTOMER_REQUESTED_RESCHEDULE',
  'WRONG_ADDRESS',
  'ADDRESS_INACCESSIBLE',
  'COD_NOT_AVAILABLE',
  'DAMAGED',
  'OTHER',
];

/// The cash collected on a COD delivery (DRIVER_API_V1 §3.3, OD-145): the
/// server's `amountToCollect` and `currency` strings exactly as received, and
/// the attempt's [idempotencyKey]. Never parsed into a number (OD-123).
class CodCollection {
  const CodCollection({
    required this.amount,
    required this.currency,
    required this.idempotencyKey,
  });
  final String amount;
  final String currency;
  final String idempotencyKey;
}

/// The proof sent with a delivery (OD-235): the recipient's name and, for a
/// PHOTO requirement, the id of the uploaded photo.
class DeliveryProofInput {
  const DeliveryProofInput({required this.recipientName, this.proofId});
  final String recipientName;
  final String? proofId;
}

/// Longest note the server accepts (DRIVER_API_V1 §3.3).
const maxActionNoteLength = 1000;

/// DRIVER_API_V1 §9.2: a search needs 2..64 characters after trimming.
const searchMinLength = 2;
const searchMaxLength = 64;

/// The trimmed query to send, or null when there is no search to run
/// (empty or shorter than [searchMinLength]). Longer input is cut to
/// [searchMaxLength] so the server never refuses a pasted text.
String? searchQueryOrNull(String? query) {
  final trimmed = query?.trim() ?? '';
  if (trimmed.characters.length < searchMinLength) return null;
  return trimmed.characters.length <= searchMaxLength
      ? trimmed
      : trimmed.characters.take(searchMaxLength).toString().trim();
}

/// `GET /driver/tasks` and `GET /driver/parcels/:id`.
class ApiTasksRepository implements TasksRepository {
  ApiTasksRepository(this._client);
  final ApiClient _client;

  @override
  Future<TaskPage> listTasks({
    TaskStatus? status,
    int page = 1,
    int pageSize = 25,
    String? query,
    CancelToken? cancelToken,
  }) async => TaskPage.fromJson(
    objectJson(
      await _client.request(
        '/driver/tasks',
        query: {
          if (status != null) 'status': status.wire,
          'page': page,
          'pageSize': pageSize,
          'q': ?searchQueryOrNull(query),
        },
        cancelToken: cancelToken,
      ),
    ),
  );

  @override
  Future<ParcelDetail> parcel(String id) async => ParcelDetail.fromJson(
    objectJson(
      await _client.request('/driver/parcels/${Uri.encodeComponent(id)}'),
    ),
  );

  Future<ParcelDetail> _write(
    String id,
    String action,
    Map<String, Object?> body,
  ) async => ParcelDetail.fromJson(
    objectJson(
      await _client.request(
        '/driver/parcels/${Uri.encodeComponent(id)}/$action',
        method: 'POST',
        data: body,
      ),
    ),
  );

  @override
  Future<ParcelDetail> startDelivery(String id, {required int revision}) =>
      _write(id, 'start-delivery', {'revision': revision});

  @override
  Future<ParcelDetail> delivered(
    String id, {
    required int revision,
    String? note,
    CodCollection? collection,
    DeliveryProofInput? proof,
  }) => _write(id, 'delivered', {
    'revision': revision,
    'note': ?note,
    if (collection != null) ...{
      'amount': collection.amount,
      'currency': collection.currency,
      'idempotencyKey': collection.idempotencyKey,
    },
    if (proof != null) ...{
      'recipientName': proof.recipientName,
      'proofId': ?proof.proofId,
    },
  });

  @override
  Future<ParcelDetail> failed(
    String id, {
    required int revision,
    required String reason,
    String? note,
  }) => _write(id, 'failed', {
    'revision': revision,
    'reason': reason,
    'note': ?note,
  });
}

/// In-memory sample tasks behaving like the server: the same JSON shapes, the
/// OD-136 order (priority rank, then age, then id), the same paging bounds,
/// 404 `PARCEL_NOT_FOUND` and the §3.3 COD rules on exact decimal strings
/// (OD-123, OD-145). Never available in release builds.
class MockTasksRepository implements TasksRepository {
  MockTasksRepository({this.codDeliveryEnabled = true});

  /// The server's `DRIVER_COD_DELIVERY_ENABLED` (OD-147); on, like local Docker.
  final bool codDeliveryEnabled;

  /// Parcels with a recorded collection, and each used idempotency key with
  /// the request it was used for (the server's MonetaryRequest).
  final Set<String> _collected = {};
  final Map<String, String> _requests = {};

  /// Simulates a collection already recorded for [id] (409 `COLLECTION_EXISTS`).
  @visibleForTesting
  void recordCollectionFor(String id) =>
      _collected.add(_find(id)['parcelId']! as String);

  /// Simulates the server changing the amount to collect (`AMOUNT_MISMATCH`).
  @visibleForTesting
  void setAmountFor(String id, String amount) =>
      _find(id)['amountToCollect'] = amount;

  /// Mutable copies, so sample actions change the sample data in memory only.
  final List<Map<String, Object?>> _parcels = [
    for (final parcel in mockParcelsInServerOrder())
      {
        ...parcel,
        'attempts': [...?(parcel['attempts'] as List?)],
      },
  ];
  static const _open = {'ASSIGNED', 'OUT_FOR_DELIVERY', 'FAILED_DELIVERY'};

  Map<String, Object?> _find(String id) {
    for (final parcel in _parcels) {
      if (parcel['parcelId'] == id) return parcel;
    }
    throw const ApiFailure(
      FailureKind.notFound,
      status: 404,
      code: 'PARCEL_NOT_FOUND',
    );
  }

  /// The server's checks for a driver action (DRIVER_API_V1 §4), then [apply].
  Future<ParcelDetail> _act(
    String id,
    int revision,
    Set<String> from,
    void Function(Map<String, Object?> parcel) apply,
  ) async {
    final parcel = _find(id);
    if (parcel['revision'] != revision) {
      throw const ApiFailure(
        FailureKind.conflict,
        status: 409,
        code: 'REVISION_CONFLICT',
      );
    }
    if (!from.contains(parcel['status'])) {
      throw const ApiFailure(
        FailureKind.conflict,
        status: 409,
        code: 'INVALID_TRANSITION',
      );
    }
    apply(parcel);
    parcel['revision'] = revision + 1;
    return ParcelDetail.fromJson(mockDetailOf(parcel));
  }

  void _attempt(
    Map<String, Object?> parcel,
    String outcome,
    String? reason,
    String? note,
  ) {
    parcel['attemptCount'] = (parcel['attemptCount']! as int) + 1;
    (parcel['attempts']! as List).add({
      'outcome': outcome,
      'reason': reason,
      'note': note,
      'createdAt': DateTime.now().toUtc().toIso8601String(),
    });
  }

  @override
  Future<ParcelDetail> startDelivery(String id, {required int revision}) =>
      _act(id, revision, const {'ASSIGNED', 'FAILED_DELIVERY'}, (parcel) {
        parcel['status'] = 'OUT_FOR_DELIVERY';
      });

  @override
  Future<ParcelDetail> delivered(
    String id, {
    required int revision,
    String? note,
    CodCollection? collection,
    DeliveryProofInput? proof,
  }) async {
    // The server checks the key first: a replay returns the parcel as it is.
    final request = collection == null
        ? null
        : [
            id,
            revision,
            note ?? '',
            collection.amount,
            collection.currency,
          ].join('|');
    if (collection != null) {
      final previous = _requests[collection.idempotencyKey];
      if (previous != null) {
        if (previous != request) throw _conflict('IDEMPOTENCY_KEY_REUSED');
        return ParcelDetail.fromJson(mockDetailOf(_find(id)));
      }
    }
    return _act(id, revision, const {'OUT_FOR_DELIVERY'}, (parcel) {
      final amount = parcel['amountToCollect']! as String;
      final currency = parcel['currency']! as String;
      if (amount.contains(RegExp('[1-9]'))) {
        if (!codDeliveryEnabled || collection == null) {
          throw _conflict('COD_REQUIRED');
        }
        if (collection.currency != currency) throw _invalid;
        if (_exact(collection.amount, currency) != _exact(amount, currency)) {
          throw _conflict('AMOUNT_MISMATCH');
        }
        if (_collected.contains(id)) throw _conflict('COLLECTION_EXISTS');
        _collected.add(id);
        _requests[collection.idempotencyKey] = request!;
      } else if (collection != null) {
        // Nothing to collect: sending an amount is 400.
        throw _invalid;
      }
      parcel['status'] = 'DELIVERED';
      _attempt(parcel, 'DELIVERED', null, note);
    });
  }

  static ApiFailure _conflict(String code) =>
      ApiFailure(FailureKind.conflict, status: 409, code: code);
  static const _invalid = ApiFailure(FailureKind.validation, status: 400);

  /// [amount] as digits with exactly the currency's decimals ("5.25" and
  /// "5.250" are the same JOD amount); 400 for anything else. String work
  /// only, so amounts above 2^53 stay exact.
  static String _exact(String amount, String currency) {
    final precision = currencyPrecision[currency];
    final match = RegExp(r'^(\d+)(?:\.(\d+))?$').firstMatch(amount);
    final fraction = match?.group(2) ?? '';
    if (precision == null || match == null || fraction.length > precision) {
      throw _invalid;
    }
    final whole = match.group(1)!.replaceFirst(RegExp(r'^0+(?=\d)'), '');
    return '$whole.${fraction.padRight(precision, '0')}';
  }

  @override
  Future<ParcelDetail> failed(
    String id, {
    required int revision,
    required String reason,
    String? note,
  }) => _act(id, revision, const {'OUT_FOR_DELIVERY'}, (parcel) {
    if (!failureReasons.contains(reason) ||
        (reason == 'OTHER' && (note == null || note.trim().isEmpty))) {
      throw const ApiFailure(FailureKind.validation, status: 400);
    }
    parcel['status'] = 'FAILED_DELIVERY';
    _attempt(parcel, 'FAILED', reason, note);
  });

  @override
  Future<TaskPage> listTasks({
    TaskStatus? status,
    int page = 1,
    int pageSize = 25,
    String? query,
    CancelToken? cancelToken,
  }) async {
    if (page < 1 || pageSize < 1 || pageSize > 100) {
      throw const ApiFailure(FailureKind.validation, status: 400);
    }
    final q = searchQueryOrNull(query);
    final matching = [
      for (final parcel in _parcels)
        if (_open.contains(parcel['status']) &&
            (status == null || parcel['status'] == status.wire) &&
            (q == null || matchesTask(Task.fromJson(mockTaskOf(parcel)), q)))
          parcel,
    ];
    final start = (page - 1) * pageSize;
    return TaskPage.fromJson({
      'items': [
        for (final parcel in matching.skip(start).take(pageSize))
          mockTaskOf(parcel),
      ],
      'total': matching.length,
      'page': page,
      'pageSize': pageSize,
    });
  }

  @override
  Future<ParcelDetail> parcel(String id) async {
    // Like the server: any status of a parcel assigned to this driver.
    return ParcelDetail.fromJson(mockDetailOf(_find(id)));
  }
}

enum TasksSource { api, mock }

/// `--dart-define=DRIVER_TASKS_SOURCE=api|mock` (default api). Returns null for
/// unknown values and for mock in release builds: sample data never ships.
TasksSource? parseTasksSource(String value, {bool release = kReleaseMode}) =>
    switch (value) {
      '' || 'api' => TasksSource.api,
      'mock' when !release => TasksSource.mock,
      _ => null,
    };

final tasksSourceProvider = Provider<TasksSource?>(
  (ref) =>
      parseTasksSource(const String.fromEnvironment('DRIVER_TASKS_SOURCE')),
);

final tasksRepositoryProvider = Provider<TasksRepository>(
  (ref) => switch (ref.watch(tasksSourceProvider)) {
    TasksSource.mock => MockTasksRepository(),
    TasksSource.api => ApiTasksRepository(ref.watch(clientProvider)),
    null => throw StateError('DRIVER_TASKS_SOURCE is not valid'),
  },
);
