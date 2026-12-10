import 'dart:async';
import 'dart:math';

import 'package:dio/dio.dart';
import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// OD-161 network rules of the driver app.
///
/// Timeouts: a reachable server accepts a connection in well under 3 s even
/// on a weak mobile network, so 10 s tells "no route" apart without false
/// alarms. Driver responses are small JSON and writes finish in about a
/// second under the company lock, so 20 s to receive (or send) leaves room
/// for a slow link while the driver is still told within a normal wait.
const connectTimeout = Duration(seconds: 10);
const receiveTimeout = Duration(seconds: 20);
const sendTimeout = Duration(seconds: 20);

/// A GET is tried at most three times in all: two retries.
const maxGetRetries = 2;

/// A 429 on a GET is retried only when Retry-After is this short; a longer
/// wait is shown to the driver instead.
const maxRetryAfter = Duration(seconds: 10);

/// Backoff before retry [attempt] (0-based): 0.5 s, then 1 s, each plus up to
/// 250 ms of jitter so many phones do not retry in step.
Duration backoffFor(int attempt, Random random) =>
    Duration(milliseconds: 500 * (1 << attempt) + random.nextInt(250));

/// Riverpod's own provider retry is off: the client's GET retries above are
/// the only automatic retries (at most two).
Duration? noProviderRetry(int retryCount, Object error) => null;

typedef NetworkWait = Future<void> Function(Duration delay);

final networkWaitProvider = Provider<NetworkWait>(
  (ref) =>
      (delay) => Future<void>.delayed(delay),
);

/// How long requests must keep failing before the banner shows (no flicker).
final connectivityDelayProvider = Provider<Duration>(
  (ref) => const Duration(seconds: 2),
);

/// Whether the server is reachable, from real requests only (no package and
/// no polling): a connection error or timeout marks it unreachable, any
/// answer from the server (also a 4xx or 5xx) marks it reachable again.
final connectivityProvider =
    NotifierProvider<ConnectivityController, SyncStatus>(
      ConnectivityController.new,
    );

class ConnectivityController extends Notifier<SyncStatus> {
  Timer? _pending;

  @override
  SyncStatus build() {
    ref.onDispose(() => _pending?.cancel());
    return SyncStatus.online;
  }

  /// A request could not reach the server. Shows offline only if no request
  /// succeeds within [connectivityDelayProvider].
  void unreachable() {
    if (state == SyncStatus.offline || _pending != null) return;
    _pending = Timer(ref.read(connectivityDelayProvider), () {
      _pending = null;
      if (ref.mounted) state = SyncStatus.offline;
    });
  }

  /// The server answered: online at once.
  void reachable() {
    _pending?.cancel();
    _pending = null;
    if (state != SyncStatus.online) state = SyncStatus.online;
  }
}

const _attemptKey = 'fleetora.attempt';

bool _unreachable(DioException error) => switch (error.type) {
  DioExceptionType.connectionError ||
  DioExceptionType.connectionTimeout ||
  DioExceptionType.receiveTimeout ||
  DioExceptionType.sendTimeout => true,
  _ => false,
};

/// Sets the timeouts, reports reachability and retries idempotent GETs only.
/// Every other method (POST, PATCH, DELETE) goes out once: the driver decides
/// whether to try again, and a COD delivery keeps its dialog's key (OD-160).
class ResilienceInterceptor extends Interceptor {
  ResilienceInterceptor({
    required this.dio,
    required this.wait,
    required this.random,
    required this.onReachable,
    required this.onUnreachable,
  });
  final Dio dio;
  final NetworkWait wait;
  final Random random;
  final void Function() onReachable;
  final void Function() onUnreachable;

  int _attempt(RequestOptions options) =>
      options.extra[_attemptKey] as int? ?? 0;

  bool _retryable(RequestOptions options) =>
      options.method.toUpperCase() == 'GET' &&
      _attempt(options) < maxGetRetries;

  Future<Response<Object?>> _retry(RequestOptions options) =>
      dio.fetch<Object?>(
        options.copyWith(
          extra: {...options.extra, _attemptKey: _attempt(options) + 1},
        ),
      );

  @override
  void onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    options
      ..connectTimeout = connectTimeout
      ..receiveTimeout = receiveTimeout;
    if (options.data != null) options.sendTimeout = sendTimeout;
    handler.next(options);
  }

  @override
  Future<void> onResponse(
    Response<dynamic> response,
    ResponseInterceptorHandler handler,
  ) async {
    onReachable();
    final options = response.requestOptions;
    final status = response.statusCode ?? 0;
    Duration? delay;
    if (_retryable(options)) {
      if (status >= 500) delay = backoffFor(_attempt(options), random);
      if (status == 429) delay = _retryAfter(response);
    }
    if (delay == null) return handler.next(response);
    await wait(delay);
    try {
      handler.resolve(await _retry(options));
    } on DioException catch (error) {
      handler.reject(error);
    }
  }

  @override
  Future<void> onError(
    DioException err,
    ErrorInterceptorHandler handler,
  ) async {
    if (!_unreachable(err)) return handler.next(err);
    onUnreachable();
    final options = err.requestOptions;
    if (!_retryable(options)) return handler.next(err);
    await wait(backoffFor(_attempt(options), random));
    try {
      handler.resolve(await _retry(options));
    } on DioException catch (error) {
      handler.next(error);
    }
  }

  /// Retry-After from the body or the header, when short enough to wait.
  static Duration? _retryAfter(Response<dynamic> response) {
    final body = response.data;
    final fromBody = body is Map ? body['retryAfterSeconds'] : null;
    final seconds = fromBody is int
        ? fromBody
        : int.tryParse(response.headers.value('retry-after')?.trim() ?? '');
    if (seconds == null || seconds < 1) return null;
    final delay = Duration(seconds: seconds);
    return delay > maxRetryAfter ? null : delay;
  }
}

/// The Dio of the driver's [ApiClient], with [ResilienceInterceptor].
Dio driverDio(Ref ref) {
  final dio = Dio();
  dio.interceptors.add(
    ResilienceInterceptor(
      dio: dio,
      wait: ref.read(networkWaitProvider),
      random: Random(),
      onReachable: () => ref.read(connectivityProvider.notifier).reachable(),
      onUnreachable: () =>
          ref.read(connectivityProvider.notifier).unreachable(),
    ),
  );
  return dio;
}
