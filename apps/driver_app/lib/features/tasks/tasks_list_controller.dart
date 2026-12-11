import 'dart:async';

import 'package:dio/dio.dart' show CancelToken;
import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/foundation.dart' show immutable;
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/clock.dart';
import '../../core/networking/resilience.dart';
import '../../core/session/driver_session.dart';
import 'data/task.dart';
import 'data/tasks_repository.dart';

/// OD-134 page size.
const tasksPageSize = 25;

/// Loaded tasks in the server's order (OD-136), never re-sorted here.
class TasksListState {
  const TasksListState({
    required this.items,
    required this.total,
    required this.nextPage,
    required this.updatedAt,
    this.loadingMore = false,
    this.loadMoreError,
  });

  final List<Task> items;
  final int total;
  final int nextPage;
  final DateTime updatedAt;
  final bool loadingMore;

  /// The failure of the last next-page request; shown in the footer only.
  final ApiFailure? loadMoreError;

  bool get hasMore => items.length < total;

  TasksListState copyWith({
    List<Task>? items,
    int? total,
    int? nextPage,
    bool? loadingMore,
    ApiFailure? loadMoreError,
    bool clearError = false,
  }) => TasksListState(
    items: items ?? this.items,
    total: total ?? this.total,
    nextPage: nextPage ?? this.nextPage,
    updatedAt: updatedAt,
    loadingMore: loadingMore ?? this.loadingMore,
    loadMoreError: clearError ? null : loadMoreError ?? this.loadMoreError,
  );
}

/// One list of the Tasks tab: a status filter (null = all) and the server
/// search (null = none; DRIVER_API_V1 §9.2, OD-176).
@immutable
class TasksQuery {
  const TasksQuery({this.status, this.search});
  final TaskStatus? status;

  /// The trimmed query sent as `q`; null when there is no search.
  final String? search;

  @override
  bool operator ==(Object other) =>
      other is TasksQuery && other.status == status && other.search == search;

  @override
  int get hashCode => Object.hash(status, search);
}

/// The signed-in driver's tasks for one [TasksQuery]. A list that is no
/// longer shown (another filter, a newer search) is disposed and its
/// request in flight is cancelled (OD-176).
final tasksListProvider = AsyncNotifierProvider.autoDispose
    .family<TasksListController, TasksListState, TasksQuery>(
      TasksListController.new,
      // OD-161: the client retries a GET at most twice; nothing more here.
      retry: noProviderRetry,
    );

class TasksListController extends AsyncNotifier<TasksListState> {
  TasksListController(this.query);
  final TasksQuery query;

  /// Cancels this list's reads when it is disposed (a superseded search).
  CancelToken? _cancel;

  /// Bumped on every first-page load, so a late next page from an older list
  /// is dropped instead of being appended to a newer one.
  int _generation = 0;
  Future<void>? _refreshing;

  @override
  Future<TasksListState> build() async {
    // Rebuilt per driver: another driver's tasks never show after a session change.
    final driverId = ref.watch(
      sessionProvider.select((session) => session.asData?.value?.id),
    );
    if (driverId == null) throw const ApiFailure(FailureKind.unauthorized);
    _generation++;
    final cancel = _cancel = CancelToken();
    ref.onDispose(cancel.cancel);
    return _firstPage();
  }

  Future<TasksListState> _firstPage() async {
    final page = await _read(1);
    return TasksListState(
      items: page.items,
      total: page.total,
      nextPage: 2,
      updatedAt: ref.read(clockProvider)(),
    );
  }

  Future<TaskPage> _read(int page) async {
    try {
      return await ref
          .read(tasksRepositoryProvider)
          .listTasks(
            status: query.status,
            page: page,
            pageSize: tasksPageSize,
            query: query.search,
            cancelToken: _cancel,
          );
    } on ApiFailure catch (failure) {
      // OD-118: reload the identity so the app shows the offboarded state.
      if (failure.code == 'DRIVER_OFFBOARDED') {
        unawaited(ref.read(sessionProvider.notifier).refreshIdentity());
      }
      rethrow;
    }
  }

  /// Loads the next page (OD-134). A failure stays in the footer; loaded
  /// tasks are never replaced.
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
      // A task can move between pages when the list changes on the server
      // between requests (OD-136); keep its first position only.
      final seen = {for (final task in latest.items) task.parcelId};
      state = AsyncData(
        latest.copyWith(
          items: [
            ...latest.items,
            for (final task in page.items)
              if (seen.add(task.parcelId)) task,
          ],
          total: page.total,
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

  /// Clears a footer failure and tries the next page again.
  Future<void> retryMore() async {
    final current = state.value;
    if (current == null || current.loadMoreError == null) return;
    state = AsyncData(current.copyWith(clearError: true));
    await loadMore();
  }

  /// OD-151 foreground refresh: reloads page 1 (through [refresh], a read
  /// only) when the shown list is older than [maxAge]. Nothing to do while
  /// loading, after a failed first read (its Error state has the retry), or
  /// while a refresh is already running.
  /// True when it reloaded.
  Future<bool> refreshIfStale(Duration maxAge) async {
    final current = state.value;
    if (current == null || state.isLoading || _refreshing != null) return false;
    final age = ref.read(clockProvider)().difference(current.updatedAt);
    if (age <= maxAge) return false;
    await refresh();
    return true;
  }

  /// Reloads page 1. Concurrent calls share one request. With tasks already
  /// shown, a failure keeps them and is rethrown for the caller to report;
  /// without tasks it becomes the Error state.
  Future<void> refresh() => _refreshing ??= _doRefresh().whenComplete(() {
    _refreshing = null;
  });

  Future<void> _doRefresh() async {
    final generation = ++_generation;
    final hadTasks = state.value != null;
    try {
      final fresh = await _firstPage();
      if (!ref.mounted || generation != _generation) return;
      state = AsyncData(fresh);
    } on ApiFailure catch (failure, stack) {
      if (!ref.mounted || generation != _generation) return;
      if (!hadTasks) {
        state = AsyncError(failure, stack);
        return;
      }
      rethrow;
    }
  }
}
