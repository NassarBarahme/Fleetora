import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter_test/flutter_test.dart';

export 'package:flutter_test/flutter_test.dart';

class MemoryTokens implements TokenStore {
  Tokens? value;
  @override
  Future<Tokens?> read() async => value;
  @override
  Future<void> write(Tokens tokens) async {
    value = tokens;
  }

  @override
  Future<void> clear() async {
    value = null;
  }
}

class Adapter implements HttpClientAdapter {
  Adapter(this.handle);
  final Future<ResponseBody> Function(RequestOptions) handle;
  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? stream,
    Future<void>? cancelFuture,
  ) => handle(options);
  @override
  void close({bool force = false}) {}
}

ResponseBody reply(Object? data, {int status = 200}) => ResponseBody.fromString(
  jsonEncode({'success': true, 'data': data}),
  status,
  headers: {
    'content-type': ['application/json'],
  },
);

ResponseBody failure(
  int status, {
  Object? message = 'Refused',
  String? code,
  int? retryAfterSeconds,
  Map<String, List<String>> headers = const {},
}) => ResponseBody.fromString(
  jsonEncode({
    'success': false,
    'data': null,
    'message': message,
    'code': ?code,
    'retryAfterSeconds': ?retryAfterSeconds,
    'timestamp': '2026-12-07T10:00:00.000Z',
  }),
  status,
  headers: {
    'content-type': ['application/json'],
    ...headers,
  },
);

/// Merchant-style paths: logout presents the access token.
const merchantPaths = AuthPaths(
  signIn: '/auth/signin',
  refresh: '/auth/refresh',
  logout: '/auth/logout',
);

/// Driver-style paths (DRIVER_API_V1 §3.1): logout presents the refresh token.
const driverPaths = AuthPaths(
  signIn: '/driver/auth/signin',
  refresh: '/driver/auth/refresh',
  logout: '/driver/auth/logout',
  logoutCredential: CredentialKind.refresh,
);

ApiClient client(
  TokenStore store,
  Future<ResponseBody> Function(RequestOptions) handle, {
  AuthPaths paths = merchantPaths,
  String origin = 'https://api.example.com',
}) => ApiClient(
  AppConfig(origin),
  store,
  authPaths: paths,
  dio: Dio()..httpClientAdapter = Adapter(handle),
);

TypeMatcher<ApiFailure> failureOf(FailureKind kind) =>
    isA<ApiFailure>().having((e) => e.kind, 'kind', kind);
