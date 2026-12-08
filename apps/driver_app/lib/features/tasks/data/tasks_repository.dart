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
}

/// In-memory sample tasks behaving like the server: the same JSON shapes, the
/// OD-136 order (priority rank, then age, then id), the same paging bounds
/// and 404 `PARCEL_NOT_FOUND`. Never available in release builds.
class MockTasksRepository implements TasksRepository {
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
      for (final parcel in mockParcelsInServerOrder())
        if (status == null || parcel['status'] == status.wire) parcel,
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
    for (final parcel in mockParcelsInServerOrder()) {
      if (parcel['parcelId'] == id) {
        return ParcelDetail.fromJson(mockDetailOf(parcel));
      }
    }
    throw const ApiFailure(
      FailureKind.notFound,
      status: 404,
      code: 'PARCEL_NOT_FOUND',
    );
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
