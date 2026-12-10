import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:fleetora_core/fleetora_core.dart';
import 'package:fleetora_driver/app/app.dart';
import 'package:fleetora_driver/app/localization/locale_state.dart';
import 'package:fleetora_driver/core/networking/resilience.dart';
import 'package:fleetora_driver/core/session/driver_session.dart';
import 'package:fleetora_driver/features/tasks/data/tasks_repository.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/misc.dart' show Override;

class MemoryTokens implements TokenStore {
  MemoryTokens([this.value]);
  Tokens? value;
  @override
  Future<Tokens?> read() async => value;
  @override
  Future<void> write(Tokens tokens) async => value = tokens;
  @override
  Future<void> clear() async => value = null;
}

/// One recorded request: method, path, query and the Authorization header.
class Call {
  Call(this.method, this.path, this.query, this.bearer, this.body, {this.options});
  final String method;
  final String path;
  final Map<String, dynamic> query;
  final String? bearer;
  final Object? body;

  /// The request options as sent (timeouts, OD-161).
  final RequestOptions? options;
  @override
  String toString() => '$method $path ${bearer ?? '-'}';
}

typedef Responder = FutureOr<ResponseBody> Function(Call call);

/// Fake backend: routes `METHOD path` to a responder and records every call.
class FakeBackend implements HttpClientAdapter {
  final routes = <String, Responder>{};
  final calls = <Call>[];
  void on(String route, Responder responder) => routes[route] = responder;

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? stream,
    Future<void>? cancelFuture,
  ) async {
    final auth = options.headers['Authorization'] as String?;
    final call = Call(
      options.method,
      options.uri.path,
      options.uri.queryParameters,
      auth?.replaceFirst('Bearer ', ''),
      options.data,
      options: options,
    );
    calls.add(call);
    final responder = routes['${options.method} ${options.uri.path}'];
    if (responder == null) return refuse(404);
    try {
      return await responder(call);
    } on DioException catch (error) {
      // A real adapter fails with the request it was sending.
      throw error.copyWith(requestOptions: options);
    }
  }

  List<String> get paths => [for (final c in calls) '${c.method} ${c.path}'];

  @override
  void close({bool force = false}) {}
}

ResponseBody ok(Object? data) => ResponseBody.fromString(
  jsonEncode({
    'success': true,
    'data': data,
    'timestamp': '2026-12-07T08:00:00.000Z',
  }),
  200,
  headers: {
    'content-type': ['application/json'],
  },
);

ResponseBody refuse(
  int status, {
  String? code,
  int? retryAfterSeconds,
  Map<String, List<String>> headers = const {},
  Object message = 'Server message that must never be shown',
}) => ResponseBody.fromString(
  jsonEncode({
    'success': false,
    'data': null,
    'message': message,
    'code': ?code,
    'retryAfterSeconds': ?retryAfterSeconds,
    'timestamp': '2026-12-07T08:00:00.000Z',
  }),
  status,
  headers: {
    'content-type': ['application/json'],
    ...headers,
  },
);

Map<String, Object?> tokenPair(String suffix) => {
  'accessToken': 'access-$suffix',
  'refreshToken': 'refresh-$suffix',
  'user': {
    'id': 'user-1',
    'role': 'DRIVER',
    'workerId': 'worker-1',
    'orgId': 'company-1',
  },
};

Map<String, Object?> me({
  bool suspended = false,
  bool offboarded = false,
  String name = 'Sami Khalil',
}) => {
  'id': 'user-1',
  'role': 'DRIVER',
  'workerId': 'worker-1',
  'companyId': 'company-1',
  'phone': '+970599100202',
  'name': name,
  'suspended': suspended,
  'offboarded': offboarded,
};

final testConfig = AppConfig('http://10.0.2.2:3001', release: false);

/// A client without the app's interceptor (raw transport tests).
ApiClient testClient(FakeBackend backend, TokenStore store) => ApiClient(
  testConfig,
  store,
  authPaths: driverAuthPaths,
  dio: Dio()..httpClientAdapter = backend,
);

ProviderContainer testContainer(
  FakeBackend backend,
  TokenStore store, {
  TasksSource tasksSource = TasksSource.api,
  List<Override> overrides = const [],
  NetworkWait? wait,
  Duration connectivityDelay = Duration.zero,
}) => ProviderContainer(
  // As in main.dart: only the client retries, a GET at most twice (OD-161).
  retry: noProviderRetry,
  overrides: [
    ...overrides,
    appConfigProvider.overrideWithValue(testConfig),
    tasksSourceProvider.overrideWithValue(tasksSource),
    // Retries do not wait in tests unless a test records the delays.
    networkWaitProvider.overrideWithValue(wait ?? (_) async {}),
    connectivityDelayProvider.overrideWithValue(connectivityDelay),
    clientProvider.overrideWith((ref) {
      // The app's Dio with its interceptor, on the fake transport.
      final client = ApiClient(
        testConfig,
        store,
        authPaths: driverAuthPaths,
        dio: driverDio(ref)..httpClientAdapter = backend,
      );
      ref.onDispose(client.dispose);
      return client;
    }),
  ],
);

/// Pumps the whole app against [backend], in [locale].
Future<ProviderContainer> pumpApp(
  WidgetTester tester,
  FakeBackend backend,
  TokenStore store, {
  Locale locale = const Locale('en'),
  TasksSource tasksSource = TasksSource.api,
  bool settle = true,
  List<Override> overrides = const [],
}) async {
  final container = testContainer(
    backend,
    store,
    tasksSource: tasksSource,
    overrides: overrides,
  );
  container.read(localeProvider.notifier).set(locale);
  await tester.pumpWidget(
    UncontrolledProviderScope(
      container: container,
      child: const FleetoraDriverApp(),
    ),
  );
  if (settle) await tester.pumpAndSettle();
  return container;
}
