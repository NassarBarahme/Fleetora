import 'package:fleetora_core/fleetora_core.dart';
import 'package:fleetora_driver/core/session/driver_session.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/fakes.dart';

void main() {
  late FakeBackend backend;
  setUp(() => backend = FakeBackend());

  test('sign-in posts phone and password to the driver path, stores the pair '
      'and loads /driver/auth/me', () async {
    final store = MemoryTokens();
    backend
      ..on('POST /driver/auth/signin', (_) => ok(tokenPair('1')))
      ..on('GET /driver/auth/me', (_) => ok(me()));
    final container = testContainer(backend, store);
    addTearDown(container.dispose);
    expect(await container.read(sessionProvider.future), isNull);

    await container
        .read(sessionProvider.notifier)
        .signInWithPhone('059 910 0202', 'Secret1');

    expect(backend.paths, ['POST /driver/auth/signin', 'GET /driver/auth/me']);
    expect(backend.calls.first.body, {
      'phone': '059 910 0202',
      'password': 'Secret1',
    });
    expect(backend.calls.first.bearer, isNull);
    expect(backend.calls.last.bearer, 'access-1');
    expect(store.value?.refreshToken, 'refresh-1');
    final identity = container.read(sessionProvider).value!;
    expect(identity.name, 'Sami Khalil');
    expect(identity.phone, '+970599100202');
  });

  test(
    'a refused sign-in keeps the session signed out and stores nothing',
    () async {
      final store = MemoryTokens();
      backend.on(
        'POST /driver/auth/signin',
        (_) => refuse(401, code: 'INVALID_CREDENTIALS'),
      );
      final container = testContainer(backend, store);
      addTearDown(container.dispose);
      await container.read(sessionProvider.future);
      await expectLater(
        container
            .read(sessionProvider.notifier)
            .signInWithPhone('0599100202', 'x'),
        throwsA(
          isA<ApiFailure>()
              .having((f) => f.kind, 'kind', FailureKind.unauthorized)
              .having((f) => f.code, 'code', 'INVALID_CREDENTIALS'),
        ),
      );
      expect(store.value, isNull);
      expect(container.read(sessionProvider).value, isNull);
      expect(container.read(sessionNoticeProvider), isFalse);
    },
  );

  test('restores a stored session from secure storage', () async {
    final store = MemoryTokens(Tokens.fromJson(tokenPair('stored')));
    backend.on('GET /driver/auth/me', (_) => ok(me()));
    final container = testContainer(backend, store);
    addTearDown(container.dispose);
    final identity = await container.read(sessionProvider.future);
    expect(identity?.workerId, 'worker-1');
    expect(backend.calls.single.bearer, 'access-stored');
  });

  test('a 401 refreshes once with the refresh token on the injected driver '
      'path, stores the rotated pair and replays the read', () async {
    final store = MemoryTokens(Tokens.fromJson(tokenPair('old')));
    backend
      ..on(
        'GET /driver/auth/me',
        (call) => call.bearer == 'access-new' ? ok(me()) : refuse(401),
      )
      ..on('POST /driver/auth/refresh', (call) {
        expect(call.bearer, 'refresh-old');
        return ok({
          ...tokenPair('new'),
          'user': {
            ...(tokenPair('new')['user']! as Map),
            'name': 'Sami Khalil',
            'email': '',
          },
        });
      });
    final container = testContainer(backend, store);
    addTearDown(container.dispose);
    final identity = await container.read(sessionProvider.future);
    expect(identity, isNotNull);
    // The identity reload sets the state first; let the replayed read finish.
    await pumpEventQueue();
    expect(backend.paths, [
      'GET /driver/auth/me',
      'POST /driver/auth/refresh',
      // onRefreshed reloads the identity, then the original read is replayed.
      'GET /driver/auth/me',
      'GET /driver/auth/me',
    ]);
    expect(store.value?.accessToken, 'access-new');
    expect(store.value?.refreshToken, 'refresh-new');
    expect(container.read(sessionNoticeProvider), isFalse);
  });

  for (final status in [401, 403]) {
    test(
      'refresh refused with $status ends the session with the OD-61 notice',
      () async {
        final store = MemoryTokens(Tokens.fromJson(tokenPair('old')));
        backend
          ..on('GET /driver/auth/me', (_) => refuse(401))
          ..on(
            'POST /driver/auth/refresh',
            (_) => refuse(status, message: 'Access Denied: Token mismatch'),
          );
        final container = testContainer(backend, store);
        addTearDown(container.dispose);
        expect(await container.read(sessionProvider.future), isNull);
        expect(store.value, isNull);
        expect(container.read(sessionNoticeProvider), isTrue);
      },
    );
  }

  test('a 403 from /driver/auth/me never ends the session (OD-61)', () async {
    final store = MemoryTokens(Tokens.fromJson(tokenPair('1')));
    var forbidden = false;
    backend.on(
      'GET /driver/auth/me',
      (_) => forbidden ? refuse(403, code: 'DRIVER_REQUIRED') : ok(me()),
    );
    final container = testContainer(backend, store);
    addTearDown(container.dispose);
    await container.read(sessionProvider.future);
    forbidden = true;
    await container.read(sessionProvider.notifier).refreshIdentity();
    expect(container.read(sessionProvider).value, isNotNull);
    expect(store.value, isNotNull);
    expect(container.read(sessionNoticeProvider), isFalse);
  });

  test('refreshIdentity picks up suspended and offboarded states', () async {
    final store = MemoryTokens(Tokens.fromJson(tokenPair('1')));
    var body = me();
    backend.on('GET /driver/auth/me', (_) => ok(body));
    final container = testContainer(backend, store);
    addTearDown(container.dispose);
    await container.read(sessionProvider.future);
    body = me(suspended: true);
    await container.read(sessionProvider.notifier).refreshIdentity();
    expect(container.read(sessionProvider).value?.suspended, isTrue);
    body = me(offboarded: true);
    await container.read(sessionProvider.notifier).refreshIdentity();
    expect(container.read(sessionProvider).value?.offboarded, isTrue);
  });

  test('logout sends the refresh token and clears the session without the '
      'session-ended notice', () async {
    final store = MemoryTokens(Tokens.fromJson(tokenPair('1')));
    backend
      ..on('GET /driver/auth/me', (_) => ok(me()))
      ..on('POST /driver/auth/logout', (_) => ok({'loggedOut': true}));
    final container = testContainer(backend, store);
    addTearDown(container.dispose);
    await container.read(sessionProvider.future);
    await container.read(sessionProvider.notifier).logout();
    final logout = backend.calls.last;
    expect('${logout.method} ${logout.path}', 'POST /driver/auth/logout');
    expect(logout.bearer, 'refresh-1');
    expect(store.value, isNull);
    expect(container.read(sessionProvider).value, isNull);
    expect(container.read(sessionNoticeProvider), isFalse);
  });

  for (final reply in [() => refuse(401), () => throw DioLikeFailure()]) {
    test(
      'logout clears locally even when the server refuses or is unreachable',
      () async {
        final store = MemoryTokens(Tokens.fromJson(tokenPair('1')));
        backend
          ..on('GET /driver/auth/me', (_) => ok(me()))
          ..on('POST /driver/auth/logout', (_) => reply());
        final container = testContainer(backend, store);
        addTearDown(container.dispose);
        await container.read(sessionProvider.future);
        await container.read(sessionProvider.notifier).logout();
        expect(store.value, isNull);
        expect(container.read(sessionProvider).value, isNull);
      },
    );
  }

  test('driver auth paths are the DRIVER_API_V1 paths and logout presents the '
      'refresh token', () {
    expect(driverAuthPaths.signIn, '/driver/auth/signin');
    expect(driverAuthPaths.refresh, '/driver/auth/refresh');
    expect(driverAuthPaths.logout, '/driver/auth/logout');
    expect(driverAuthPaths.logoutCredential, CredentialKind.refresh);
  });
}

class DioLikeFailure implements Exception {}
