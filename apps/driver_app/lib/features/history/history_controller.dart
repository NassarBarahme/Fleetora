import 'dart:async';

import 'package:dio/dio.dart' show CancelToken;
import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/foundation.dart' show immutable;
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/clock.dart';
import '../../core/networking/resilience.dart';
import '../../core/session/driver_session.dart';
import 'data/history.dart';
import 'data/history_repository.dart';

/// OD-134 page size, as for the tasks.
const historyPageSize = 25;

/// The range control of the History tab (OD-175): today, the last 7 days or
/// the last 30 days, each ending today (Asia/Hebron business dates).
enum HistoryRange {
  today(1),
  week(7),
  month(30);

  const HistoryRange(this.days);
  final int days;

  /// `from`/`to` for [today] (`yyyy-MM-dd`), both inclusive.
  ({String from, String to}) datesEnding(String today) =>
      (from: addCalendarDays(today, -(days - 1)), to: today);
}

/// One history list: range, outcome filter (null = all) and server search.
@immutable
class HistoryQuery {
  const HistoryQuery({
    this.range = HistoryRange.today,
    this.status,
    this.search,
  });
  final HistoryRange range;
  final HistoryStatus? status;

  /// The trimmed query sent as `q`; null when there is no search.
  final String? search;

  HistoryQuery copyWith({
    HistoryRange? range,
    HistoryStatus? Function()? status,
    String? Function()? search,
  }) => HistoryQuery(
    range: range ?? this.range,
    status: status == null ? this.status : status(),
    search: search == null ? this.search : search(),
  );

  @override
  bool operator ==(Object other) =>
      other is HistoryQuery &&
      other.range == range &&
      other.status == status &&
      other.search == search;

  @override
  int get hashCode => Object.hash(range, status, search);
}

/// Loaded history entries in the server's order (newest first), never
/// re-sorted on the phone.
class HistoryListState {
  const HistoryListState({
    required this.items,
    required this.total,
    required this.totals,
    required this.nextPage,
    required this.updatedAt,
    this.loadingMore = false,
    this.loadMoreError,
  });

  final List<HistoryItem> items;
  final int total;
  final HistoryTotals totals;
  final int nextPage;
  final DateTime updatedAt;
  final bool loadingMore;
  final ApiFailure? loadMoreError;

  bool get hasMore => items.length < total;

  HistoryListState copyWith({
    List<HistoryItem>? items,
    int? total,
    HistoryTotals? totals,
    int? nextPage,
    bool? loadingMore,
    ApiFailure? loadMoreError,
    bool clearError = false,
  }) => HistoryListState(
    items: items ?? this.items,
    total: total ?? this.total,
    totals: totals ?? this.totals,
    nextPage: nextPage ?? this.nextPage,
    updatedAt: updatedAt,
    loadingMore: loadingMore ?? this.loadingMore,
    loadMoreError: clearError ? null : loadMoreError ?? this.loadMoreError,
  );
}

/// The signed-in driver's history for one [HistoryQuery]. Kept in memory
/// only; rebuilt per driver; a superseded list cancels its read (OD-175).
final historyListProvider = AsyncNotifierProvider.autoDispose
    .family<HistoryListController, HistoryListState, HistoryQuery>(
      HistoryListController.new,
      retry: noProviderRetry,
    );

class HistoryListController extends AsyncNotifier<HistoryListState> {
  HistoryListController(this.query);
  final HistoryQuery query;

  int _generation = 0;
  CancelToken? _cancel;
  Future<void>? _refreshing;

  /// The dates of this list, fixed when it is first built so every page
  /// asks for the same range even across midnight.
  late ({String from, String to}) _dates;

  @override
  Future<HistoryListState> build() async {
    final driverId = ref.watch(
      sessionProvider.select((session) => session.asData?.value?.id),
    );
    if (driverId == null) throw const ApiFailure(FailureKind.unauthorized);
    _generation++;
    final cancel = _cancel = CancelToken();
    ref.onDispose(cancel.cancel);
    _dates = query.range.datesEnding(businessDateOf(ref.read(clockProvider)()));
    return _firstPage();
  }

  Future<HistoryListState> _firstPage() async {
    final page = await _read(1);
    return HistoryListState(
      items: page.items,
      total: page.total,
      totals: page.totals,
      nextPage: 2,
      updatedAt: ref.read(clockProvider)(),
    );
  }

  Future<HistoryResultPage> _read(int page) async {
    try {
      return await ref
          .read(historyRepositoryProvider)
          .history(
            from: _dates.from,
            to: _dates.to,
            status: query.status,
            query: query.search,
            page: page,
            pageSize: historyPageSize,
            cancelToken: _cancel,
          );
    } on ApiFailure catch (failure) {
      if (failure.code == 'DRIVER_OFFBOARDED') {
        unawaited(ref.read(sessionProvider.notifier).refreshIdentity());
      }
      rethrow;
    }
  }

  /// The next page (OD-134); a failure stays in the footer.
  Future<void> loadMore() async {
    final current = state.value;
    if (current == null ||
        !current.hasMore ||
        current.loadingMore ||
        current.loadMoreError != null ||
        _refreshing != null) {
      return;
    }
    final generation = _generation;
    state = AsyncData(current.copyWith(loadingMore: true, clearError: true));
    try {
      final page = await _read(current.nextPage);
      if (!ref.mounted || generation != _generation) return;
      final latest = state.value ?? current;
      final seen = {for (final item in latest.items) item.id};
      state = AsyncData(
        latest.copyWith(
          items: [
            ...latest.items,
            for (final item in page.items)
              if (seen.add(item.id)) item,
          ],
          total: page.total,
          totals: page.totals,
          nextPage: latest.nextPage + 1,
          loadingMore: false,
          clearError: true,
        ),
      );
    } on ApiFailure catch (failure) {
      if (!ref.mounted || generation != _generation) return;
      final latest = state.value ?? current;
      state = AsyncData(
        latest.copyWith(loadingMore: false, loadMoreError: failure),
      );
    }
  }

  Future<void> retryMore() async {
    final current = state.value;
    if (current == null || current.loadMoreError == null) return;
    state = AsyncData(current.copyWith(clearError: true));
    await loadMore();
  }

  /// Page 1 again for a new "today" (pull-to-refresh). A failure keeps the
  /// shown entries and is rethrown for the caller to report.
  Future<void> refresh() => _refreshing ??= _doRefresh().whenComplete(() {
    _refreshing = null;
  });

  Future<void> _doRefresh() async {
    final generation = ++_generation;
    final hadItems = state.value != null;
    _dates = query.range.datesEnding(businessDateOf(ref.read(clockProvider)()));
    try {
      final fresh = await _firstPage();
      if (!ref.mounted || generation != _generation) return;
      state = AsyncData(fresh);
    } on ApiFailure catch (failure, stack) {
      if (!ref.mounted || generation != _generation) return;
      if (!hadItems) {
        state = AsyncError(failure, stack);
        return;
      }
      rethrow;
    }
  }
}

/// Today's summary for the signed-in driver (DRIVER_API_V1 §9.3). The date
/// is the server's "today" (Asia/Hebron); a failure hides the card's
/// figures and offers a retry, never invented zeros.
final daySummaryProvider = FutureProvider.autoDispose<DaySummary>((ref) async {
  final driverId = ref.watch(
    sessionProvider.select((session) => session.asData?.value?.id),
  );
  if (driverId == null) throw const ApiFailure(FailureKind.unauthorized);
  return ref.read(historyRepositoryProvider).daySummary();
}, retry: (_, _) => null);
