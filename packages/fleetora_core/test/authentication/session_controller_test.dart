import 'package:dio/dio.dart';
import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../support/api_test_support.dart';

/// Routes the test responds to; each test swaps [handler].
late Future<ResponseBody> Function(RequestOptions) handler;
late MemoryTokens store;

final testClientProvider = Provider<ApiClient>((ref) {
  final api = client(store, (r) => handler(r), paths: driverPaths);
  ref.onDispose(api.dispose);
  return api;
});

final ended = <SessionEndReason>[];

class TestSession extends SessionControllerBase<String> {
  @override
  ApiClient watchClient() => ref.watch(testClientProvider);
  @override
  ApiClient readClient() => ref.read(testClientProvider);
  @override
  Future<String> fetchIdentity(
    ApiClient client, {
    required bool replayed,
  }) async {
    final data = objectJson(
      await client.request('/driver/auth/me', replayed: replayed),
    );
    final name = data['name'];
    if (name is! String) throw const ApiFailure(FailureKind.invalidResponse);
    return name;
  }

  @override
  void onSessionEnded(SessionEndReason reason) => ended.add(reason);
}

final testSessionProvider = AsyncNotifierProvider<TestSession, String?>(
  TestSession.new,
);

void main() {
  late ProviderContainer container;
  setUp(() {
    ended.clear();
    store = MemoryTokens();
    // No automatic retry: each test controls every response.
    container = ProviderContainer(retry: (retryCount, error) => null);
  });
  tearDown(() => container.dispose());

  Future<String?> settle() => container.read(testSessionProvider.future);

  test('no stored tokens restores to signed out without a request', () async {
    var calls = 0;
    handler = (_) async {
      calls++;
      return reply(null);
    };
    expect(await settle(), isNull);
    expect(calls, 0);
  });

  test('stored tokens restore the identity from secure storage', () async {
    store.value = const Tokens(accessToken: 'a', refreshToken: 'r');
    handler = (r) async {
      expect(r.headers['Authorization'], 'Bearer a');
      return reply({'name': 'Driver One'});
    };
    expect(await settle(), 'Driver One');
  });

  test('restore with an ended session (refresh 401) lands signed out, tokens cleared', () async {
    store.value = const Tokens(accessToken: 'a', refreshToken: 'r');
    handler = (_) async => failure(401);
    expect(await settle(), isNull);
    expect(store.value, isNull);
    expect(container.read(testSessionProvider).value, isNull);
  });

  test('restore that hits a transient network failure surfaces an error and keeps tokens', () async {
    store.value = const Tokens(accessToken: 'a', refreshToken: 'r');
    handler = (r) async => throw DioException(
      requestOptions: r,
      type: DioExceptionType.connectionError,
    );
    await expectLater(settle(), throwsA(failureOf(FailureKind.network)));
    expect(store.value, isNotNull);
  });

  test('sign-in stores tokens then loads the identity', () async {
    await settle();
    handler = (r) async => r.path == '/driver/auth/signin'
        ? reply({
            'accessToken': 'a',
            'refreshToken': 'r',
            'user': {'id': 'u'},
          })
        : reply({'name': 'Driver One'});
    await container.read(testSessionProvider.notifier).signIn({
      'phone': '0599100202',
      'password': 'x',
    });
    expect(container.read(testSessionProvider).value, 'Driver One');
    expect(store.value!.refreshToken, 'r');
  });

  test(
    'sign-in whose identity load fails does not leave tokens behind',
    () async {
      await settle();
      handler = (r) async => r.path == '/driver/auth/signin'
          ? reply({'accessToken': 'a', 'refreshToken': 'r'})
          : failure(500);
      await expectLater(
        container.read(testSessionProvider.notifier).signIn({
          'phone': '0599100202',
          'password': 'x',
        }),
        throwsA(failureOf(FailureKind.server)),
      );
      expect(store.value, isNull);
    },
  );

  test('a later 401 that refresh cannot fix ends the session with the expired reason', () async {
    store.value = const Tokens(accessToken: 'a', refreshToken: 'r');
    handler = (_) async => reply({'name': 'Driver One'});
    expect(await settle(), 'Driver One');
    handler = (_) async => failure(401);
    await expectLater(
      container.read(testClientProvider).request('/driver/tasks'),
      throwsA(failureOf(FailureKind.unauthorized)),
    );
    expect(container.read(testSessionProvider).value, isNull);
    expect(ended, [SessionEndReason.expired]);
  });

  test('403 on identity refresh keeps the session (OD-61)', () async {
    store.value = const Tokens(accessToken: 'a', refreshToken: 'r');
    handler = (_) async => reply({'name': 'Driver One'});
    expect(await settle(), 'Driver One');
    handler = (_) async => failure(403, code: 'DRIVER_REQUIRED');
    await container.read(testSessionProvider.notifier).refreshIdentity();
    expect(container.read(testSessionProvider).value, 'Driver One');
    expect(store.value, isNotNull);
    expect(ended, isEmpty);
  });

  test('a refreshed token pair reloads the identity', () async {
    store.value = const Tokens(accessToken: 'old', refreshToken: 'r');
    handler = (_) async => reply({'name': 'Before'});
    expect(await settle(), 'Before');
    handler = (r) async {
      if (r.path == '/driver/auth/refresh') {
        return reply({'accessToken': 'new', 'refreshToken': 'r2'});
      }
      return r.headers['Authorization'] == 'Bearer old'
          ? failure(401)
          : reply({'name': 'After'});
    };
    await container.read(testClientProvider).request('/driver/tasks');
    expect(container.read(testSessionProvider).value, 'After');
  });

  test(
    'logout signs out with the signedOut reason, not a session-ended notice',
    () async {
      store.value = const Tokens(accessToken: 'a', refreshToken: 'r');
      handler = (_) async => reply({'name': 'Driver One'});
      expect(await settle(), 'Driver One');
      handler = (r) async {
        expect(r.path, '/driver/auth/logout');
        expect(r.headers['Authorization'], 'Bearer r');
        return reply({'loggedOut': true});
      };
      await container.read(testSessionProvider.notifier).logout();
      expect(container.read(testSessionProvider).value, isNull);
      expect(ended, [SessionEndReason.signedOut]);
      expect(store.value, isNull);
    },
  );
}
