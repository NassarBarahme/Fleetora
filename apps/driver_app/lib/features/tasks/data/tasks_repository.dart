import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/session/driver_session.dart';
import 'mock_tasks.dart';
import 'task.dart';

/// The driver's assigned tasks and parcels (DRIVER_API_V1 §3.2).
///
/// The order of [listTasks] is the server's (OD-136); callers never re-sort.
abstract interface class TasksRepository {
  Future<TaskPage> listTasks({
    TaskStatus? status,
    int page = 1,
    int pageSize = 25,
  });

  /// 404 `PARCEL_NOT_FOUND` when the parcel is not assigned to this driver.
  Future<ParcelDetail> parcel(String id);

  /// DRIVER_API_V1 §3.3. Each write sends the parcel's current [revision] and
  /// returns the updated ParcelDetail. Never replayed automatically.
  Future<ParcelDetail> startDelivery(String id, {required int revision});
  Future<ParcelDetail> delivered(
    String id, {
    required int revision,
    String? note,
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

/// Longest note the server accepts (DRIVER_API_V1 §3.3).
const maxActionNoteLength = 1000;

/// `GET /driver/tasks` and `GET /driver/parcels/:id`.
class ApiTasksRepository implements TasksRepository {
  ApiTasksRepository(this._client);
  final ApiClient _client;

  @override
  Future<TaskPage> listTasks({
    TaskStatus? status,
    int page = 1,
    int pageSize = 25,
  }) async => TaskPage.fromJson(
    objectJson(
      await _client.request(
        '/driver/tasks',
        query: {
          if (status != null) 'status': status.wire,
          'page': page,
          'pageSize': pageSize,
        },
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
  }) => _write(id, 'delivered', {'revision': revision, 'note': ?note});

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
/// OD-136 order (priority rank, then age, then id), the same paging bounds
/// and 404 `PARCEL_NOT_FOUND`. Never available in release builds.
class MockTasksRepository implements TasksRepository {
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
  }) => _act(id, revision, const {'OUT_FOR_DELIVERY'}, (parcel) {
    final amount = double.parse(parcel['amountToCollect']! as String);
    if (amount > 0) {
      throw const ApiFailure(
        FailureKind.conflict,
        status: 409,
        code: 'COD_REQUIRED',
      );
    }
    parcel['status'] = 'DELIVERED';
    _attempt(parcel, 'DELIVERED', null, note);
  });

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
  }) async {
    if (page < 1 || pageSize < 1 || pageSize > 100) {
      throw const ApiFailure(FailureKind.validation, status: 400);
    }
    final matching = [
      for (final parcel in _parcels)
        if (_open.contains(parcel['status']) &&
            (status == null || parcel['status'] == status.wire))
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
