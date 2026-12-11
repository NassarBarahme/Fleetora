import 'package:dio/dio.dart';

import '../authentication/token_store.dart';
import '../config/app_config.dart';
import '../errors/api_failure.dart';
import 'auth_paths.dart';
import 'tokens.dart';

Map<String, Object?> objectJson(Object? value) {
  if (value is Map<String, Object?>) return value;
  throw const ApiFailure(FailureKind.invalidResponse);
}

/// Why the local session ended.
enum SessionEndReason {
  /// The user signed out on this device.
  signedOut,

  /// The server ended the session (401 that refresh cannot fix, or a refresh
  /// refused because a newer sign-in replaced it). Show the OD-61 notice.
  expired,
}

final _machineCode = RegExp(r'^[A-Z][A-Z0-9_]{0,63}$');

/// HTTP client for the Fleetora API envelope with token lifecycle.
///
/// - Refresh is single-flight: concurrent 401s share one refresh call.
/// - Only safe reads (GET) replay automatically, once; a POST is never replayed.
/// - OD-61: a 401 that refresh cannot fix ends the session; a 403 never does,
///   except on the refresh call itself (token mismatch: the session was replaced).
class ApiClient {
  ApiClient(
    AppConfig config,
    this._store, {
    required AuthPaths authPaths,
    Dio? dio,
  }) : _paths = authPaths,
       _dio = dio ?? Dio(),
       _base = config.apiBaseUrl {
    authPaths.validate();
    _dio.options = BaseOptions(
      baseUrl: _base,
      connectTimeout: const Duration(seconds: 15),
      receiveTimeout: const Duration(seconds: 25),
      sendTimeout: const Duration(seconds: 25),
      followRedirects: false,
      validateStatus: (status) => status != null,
    );
  }
  final AuthPaths _paths;
  final Dio _dio;
  final String _base;
  final TokenStore _store;
  Tokens? _tokens;
  int _generation = 0;
  Future<void>? _refreshing;
  Future<void> _storageOperation = Future<void>.value();
  void Function(SessionEndReason reason)? onSessionEnded;
  Future<void> Function()? onRefreshed;
  int get generation => _generation;

  Future<bool> restore() async {
    final generation = _generation;
    final tokens = await _store.read();
    if (generation != _generation) return false;
    _tokens = tokens;
    return tokens != null;
  }

  /// Posts [credentials] to the sign-in path, stores the returned token pair and
  /// returns the response `data` (which may carry a `user` summary).
  Future<Map<String, Object?>> signIn(Map<String, Object?> credentials) async {
    final generation = ++_generation;
    final result = objectJson(
      await request(
        _paths.signIn,
        method: 'POST',
        data: credentials,
        authenticated: false,
      ),
    );
    final tokens = _parseTokens(result);
    if (generation != _generation) {
      throw const ApiFailure(FailureKind.sessionChanged);
    }
    await _writeTokens(tokens, generation);
    return result;
  }

  Tokens _parseTokens(Object? value) {
    try {
      return Tokens.fromJson(objectJson(value));
    } on Object {
      throw const ApiFailure(FailureKind.invalidResponse);
    }
  }

  Future<void> clear({
    SessionEndReason reason = SessionEndReason.expired,
  }) async {
    _generation++;
    _tokens = null;
    try {
      await _serializeStore(_store.clear);
    } finally {
      // Notify after storage is cleared, so a signed-out state never coexists
      // with restorable tokens.
      onSessionEnded?.call(reason);
    }
  }

  /// Ends the session on the server, then always clears it locally, even when
  /// the server is unreachable or already considers the token invalid.
  Future<void> logout() async {
    final generation = _generation;
    final tokens = _tokens;
    try {
      if (tokens != null) {
        final bearer = switch (_paths.logoutCredential) {
          CredentialKind.access => tokens.accessToken,
          CredentialKind.refresh => tokens.refreshToken,
        };
        await request(
          _paths.logout,
          method: 'POST',
          authenticated: false,
          headers: {'Authorization': 'Bearer $bearer'},
        );
      }
    } finally {
      if (generation == _generation) {
        await clear(reason: SessionEndReason.signedOut);
      }
    }
  }

  Future<void> _refresh() {
    final existing = _refreshing;
    if (existing != null) return existing;
    final generation = _generation;
    final token = _tokens?.refreshToken;
    final future = () async {
      if (token == null) throw const ApiFailure(FailureKind.unauthorized);
      final Object? data;
      try {
        data = await request(
          _paths.refresh,
          method: 'POST',
          authenticated: false,
          headers: {'Authorization': 'Bearer $token'},
        );
      } on ApiFailure catch (failure) {
        // 401: the session ended. 403 on refresh: token mismatch, a newer
        // sign-in replaced this session (OD-61, OD-119). Both end it.
        if (failure.kind == FailureKind.unauthorized ||
            failure.kind == FailureKind.forbidden) {
          throw ApiFailure(
            FailureKind.unauthorized,
            status: failure.status,
            code: failure.code,
          );
        }
        rethrow;
      }
      if (_generation != generation) {
        throw const ApiFailure(FailureKind.sessionChanged);
      }
      final tokens = _parseTokens(data);
      await _writeTokens(tokens, generation);
      await onRefreshed?.call();
    }();
    _refreshing = future.whenComplete(() {
      _refreshing = null;
    });
    return _refreshing!;
  }

  Future<void> _serializeStore(Future<void> Function() operation) {
    final next = _storageOperation.then((_) => operation());
    _storageOperation = next.then<void>(
      (_) {},
      onError: (Object error, StackTrace stack) {},
    );
    return next;
  }

  Future<void> _writeTokens(Tokens tokens, int generation) =>
      _serializeStore(() async {
        if (generation != _generation) {
          throw const ApiFailure(FailureKind.sessionChanged);
        }
        await _store.write(tokens);
        if (generation != _generation) {
          await _store.clear();
          throw const ApiFailure(FailureKind.sessionChanged);
        }
        _tokens = tokens;
      });

  Future<Object?> request(
    String path, {
    String method = 'GET',
    Object? data,
    Map<String, Object?>? query,
    Map<String, String>? headers,
    bool authenticated = true,
    bool replayed = false,
    CancelToken? cancelToken,
  }) async {
    if (!isApiPath(path)) {
      throw const ApiFailure(FailureKind.validation);
    }
    final generation = _generation;
    Response<Object?> response;
    try {
      response = await _dio.request<Object?>(
        path,
        data: data,
        queryParameters: query,
        cancelToken: cancelToken,
        options: Options(
          method: method,
          headers: {
            if (authenticated && _tokens != null)
              'Authorization': 'Bearer ${_tokens!.accessToken}',
            ...?headers,
          },
        ),
      );
    } on DioException {
      throw const ApiFailure(FailureKind.network);
    }
    if (authenticated && generation != _generation) {
      throw const ApiFailure(FailureKind.sessionChanged);
    }
    final status = response.statusCode ?? 502;
    if (status == 401 && authenticated) {
      if (method == 'GET' && !replayed && _tokens != null) {
        try {
          await _refresh();
        } on ApiFailure catch (failure) {
          if (failure.kind == FailureKind.unauthorized) await clear();
          rethrow;
        }
        return request(
          path,
          method: method,
          data: data,
          query: query,
          headers: headers,
          replayed: true,
          cancelToken: cancelToken,
        );
      }
      await clear();
    }
    if (status < 200 || status >= 300) {
      throw _failure(status, response);
    }
    final envelope = objectJson(response.data);
    if (envelope['success'] != true || !envelope.containsKey('data')) {
      throw const ApiFailure(FailureKind.invalidResponse);
    }
    return envelope['data'];
  }

  /// Reads only the machine fields of the error envelope; `message` is never kept.
  static ApiFailure _failure(int status, Response<Object?> response) {
    final body = response.data;
    final envelope = body is Map<String, Object?>
        ? body
        : const <String, Object?>{};
    final rawCode = envelope['code'];
    final code = rawCode is String && _machineCode.hasMatch(rawCode)
        ? rawCode
        : null;
    int? retryAfter;
    if (status == 429) {
      final fromBody = envelope['retryAfterSeconds'];
      retryAfter = fromBody is int
          ? fromBody
          : int.tryParse(response.headers.value('retry-after')?.trim() ?? '');
      if (retryAfter != null && (retryAfter < 1 || retryAfter > 86400)) {
        retryAfter = null;
      }
    }
    return ApiFailure(
      switch (status) {
        400 || 413 || 422 => FailureKind.validation,
        401 => FailureKind.unauthorized,
        403 => FailureKind.forbidden,
        404 => FailureKind.notFound,
        409 => FailureKind.conflict,
        429 => FailureKind.rateLimited,
        _ => FailureKind.server,
      },
      status: status,
      code: code,
      retryAfterSeconds: retryAfter,
    );
  }

  void dispose() {
    _generation++;
    _tokens = null;
    _dio.close(force: true);
  }
}
