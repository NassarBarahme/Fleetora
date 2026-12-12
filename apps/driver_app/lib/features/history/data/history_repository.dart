import 'package:dio/dio.dart' show CancelToken;
import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/clock.dart';
import '../../../core/session/driver_session.dart';
import '../../tasks/data/tasks_repository.dart';
import 'history.dart';

/// The driver's history and day summary (DRIVER_API_V1 §9.1, §9.3). Online
/// only: nothing is cached on the device (DRIVER_APP_SECURITY.md, OD-175).
abstract interface class HistoryRepository {
  /// [from] and [to] are Asia/Hebron business dates (`yyyy-MM-dd`).
  Future<HistoryResultPage> history({
    required String from,
    required String to,
    HistoryStatus? status,
    String? query,
    int page = 1,
    int pageSize = 25,
    CancelToken? cancelToken,
  });

  Future<DaySummary> daySummary({String? date});
}

class ApiHistoryRepository implements HistoryRepository {
  ApiHistoryRepository(this._client);
  final ApiClient _client;

  @override
  Future<HistoryResultPage> history({
    required String from,
    required String to,
    HistoryStatus? status,
    String? query,
    int page = 1,
    int pageSize = 25,
    CancelToken? cancelToken,
  }) async => HistoryResultPage.fromJson(
    objectJson(
      await _client.request(
        '/driver/tasks/history',
        query: {
          'from': from,
          'to': to,
          if (status != null) 'status': status.wire,
          'q': ?searchQueryOrNull(query),
          'page': page,
          'pageSize': pageSize,
        },
        cancelToken: cancelToken,
      ),
    ),
  );

  @override
  Future<DaySummary> daySummary({String? date}) async => DaySummary.fromJson(
    objectJson(
      await _client.request('/driver/summary/day', query: {'date': ?date}),
    ),
  );
}

/// Sample mode (`DRIVER_TASKS_SOURCE=mock`): no history and a zero day, so
/// no invented outcomes or money appear.
class EmptyHistoryRepository implements HistoryRepository {
  const EmptyHistoryRepository(this.today);
  final String Function() today;

  @override
  Future<HistoryResultPage> history({
    required String from,
    required String to,
    HistoryStatus? status,
    String? query,
    int page = 1,
    int pageSize = 25,
    CancelToken? cancelToken,
  }) async => HistoryResultPage(
    items: const [],
    total: 0,
    totals: const HistoryTotals(all: 0, delivered: 0, failed: 0),
    from: from,
    to: to,
  );

  @override
  Future<DaySummary> daySummary({String? date}) async => DaySummary(
    date: date ?? today(),
    assigned: 0,
    outForDelivery: 0,
    deliveredToday: 0,
    failedToday: 0,
    currency: 'ILS',
    expectedOpen: '0.00',
    collectedToday: '0.00',
    codDeliveriesToday: 0,
  );
}

final historyRepositoryProvider = Provider<HistoryRepository>(
  (ref) => switch (ref.watch(tasksSourceProvider)) {
    TasksSource.mock => EmptyHistoryRepository(
      () => businessDateOf(ref.read(clockProvider)()),
    ),
    TasksSource.api => ApiHistoryRepository(ref.watch(clientProvider)),
    null => throw StateError('DRIVER_TASKS_SOURCE is not valid'),
  },
);
