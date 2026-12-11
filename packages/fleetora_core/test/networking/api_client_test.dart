import 'dart:async';

import 'package:dio/dio.dart';
import 'package:fleetora_core/fleetora_core.dart';

import '../support/api_test_support.dart';

class DelayedTokens extends MemoryTokens {
  final entered = Completer<void>();
  final release = Completer<void>();
  bool first = true;
  @override
  Future<void> write(Tokens tokens) async {
    if (first) {
      first = false;
      entered.complete();
      await release.future;
    }
    await super.write(tokens);
  }
}

MemoryTokens stored([String access = 'old', String refresh = 'refresh']) =>
    MemoryTokens()..value = Tokens(accessToken: access, refreshToken: refresh);

void main() {
  group('ported from apps/merchant_app', () {
    test('restored sessions attach their stored access token', () async {
      final api = client(stored('stored-access', 'stored-refresh'), (
        request,
      ) async {
        expect(request.headers['Authorization'], 'Bearer stored-access');
        return reply({'items': <Object?>[]});
      });
      addTearDown(api.dispose);
      expect(await api.restore(), isTrue);
      expect(await api.request('/merchant/parcels'), {'items': <Object?>[]});
    });

    test(
      'transient refresh failure keeps the session and does not replay',
      () async {
        final ends = <SessionEndReason>[];
        final paths = <String>[];
        final store = stored();
        final api = client(store, (request) async {
          paths.add(request.path);
          if (request.path == '/auth/refresh') {
            throw DioException(
              requestOptions: request,
              type: DioExceptionType.connectionError,
            );
          }
          return reply(null, status: 401);
        })..onSessionEnded = ends.add;
        addTearDown(api.dispose);
        await api.restore();
        await expectLater(
          api.request('/merchant/me'),
          throwsA(failureOf(FailureKind.network)),
        );
        expect(paths, ['/merchant/me', '/auth/refresh']);
        expect(store.value!.accessToken, 'old');
        expect(ends, isEmpty);
      },
    );

    test('placeholder success and invalid envelopes are rejected', () async {
      for (final body in [
        '{}',
        '{"success":true}',
        '{"success":false,"data":{}}',
        '[]',
      ]) {
        final api = client(
          MemoryTokens(),
          (_) async => ResponseBody.fromString(
            body,
            200,
            headers: {
              'content-type': ['application/json'],
            },
          ),
        );
        await expectLater(
          api.request('/merchant/me'),
          throwsA(failureOf(FailureKind.invalidResponse)),
        );
        api.dispose();
      }
    });

    test(
      'a delayed old secure-storage write cannot erase a later sign-in',
      () async {
        final store = DelayedTokens();
        var attempts = 0;
        final api = client(
          store,
          (request) async => reply({
            'accessToken': 'access-${++attempts}',
            'refreshToken': 'fixture-refresh',
          }),
        );
        final old = api.signIn({
          'email': 'old@example.invalid',
          'password': 'x',
        });
        final oldRejected = expectLater(
          old,
          throwsA(failureOf(FailureKind.sessionChanged)),
        );
        await store.entered.future;
        final clear = api.clear();
        final next = api.signIn({
          'email': 'new@example.invalid',
          'password': 'x',
        });
        store.release.complete();
        await oldRejected;
        await clear;
        await next;
        expect(store.value!.accessToken, 'access-2');
        api.dispose();
      },
    );

    test('POST is never replayed on 401 and credentials are cleared', () async {
      var attempts = 0;
      final store = stored();
      final api = client(store, (_) async {
        attempts++;
        return reply(null, status: 401);
      });
      await api.restore();
      await expectLater(
        api.request('/merchant/parcels', method: 'POST', data: {'a': 1}),
        throwsA(failureOf(FailureKind.unauthorized)),
      );
      expect(attempts, 1);
      expect(store.value, isNull);
      api.dispose();
    });

    test('uncertain write timeout is not retried', () async {
      var calls = 0;
      final api = client(MemoryTokens(), (request) async {
        calls++;
        throw DioException(
          requestOptions: request,
          type: DioExceptionType.receiveTimeout,
        );
      });
      await expectLater(
        api.request('/merchant/parcels', method: 'POST'),
        throwsA(failureOf(FailureKind.network)),
      );
      expect(calls, 1);
      api.dispose();
    });

    test('0.8.0: a cancelled read stops and fails as network', () async {
      final started = Completer<void>();
      final token = CancelToken();
      final api = client(MemoryTokens(), (request) async {
        expect(request.cancelToken, same(token));
        started.complete();
        await Future<void>.delayed(const Duration(milliseconds: 50));
        return reply({'late': true});
      });
      final assertion = expectLater(
        api.request('/driver/tasks', cancelToken: token),
        throwsA(failureOf(FailureKind.network)),
      );
      await started.future;
      token.cancel();
      await assertion;
      api.dispose();
    });

    test('response from a prior session is discarded', () async {
      final api = client(MemoryTokens(), (request) async {
        await Future<void>.delayed(const Duration(milliseconds: 30));
        return reply({'private': 'old'});
      });
      final assertion = expectLater(
        api.request('/merchant/statement'),
        throwsA(failureOf(FailureKind.sessionChanged)),
      );
      await api.clear();
      await assertion;
      api.dispose();
    });

    test('raw backend messages never reach toString', () async {
      final api = client(
        MemoryTokens(),
        (_) async => failure(403, message: 'secret password connection'),
      );
      await expectLater(
        api.request('/merchant/statement'),
        throwsA(
          failureOf(FailureKind.forbidden)
              .having((e) => e.toString().contains('secret'), 'leak', false),
        ),
      );
      api.dispose();
    });

    test('request rejects external URLs and protocol-relative paths', () async {
      final api = client(MemoryTokens(), (_) async => reply(null));
      await expectLater(
        api.request('//attacker.example'),
        throwsA(isA<ApiFailure>()),
      );
      await expectLater(
        api.request('https://attacker.example'),
        throwsA(isA<ApiFailure>()),
      );
      api.dispose();
    });
  });

  group('injected auth paths', () {
    for (final (name, paths, signInBody) in [
      (
        'merchant',
        merchantPaths,
        {'email': 'm@example.invalid', 'password': 'p'},
      ),
      ('driver', driverPaths, {'phone': '0599100202', 'password': 'p'}),
    ]) {
      test(
        '$name: sign-in, refresh and replay use only the injected paths',
        () async {
          final seen = <String>[];
          final store = MemoryTokens();
          final api = client(store, (request) async {
            seen.add('${request.method} ${request.path}');
            if (request.path == paths.signIn) {
              expect(request.data, signInBody);
              expect(request.headers['Authorization'], isNull);
              return reply({
                'accessToken': 'a1',
                'refreshToken': 'r1',
                'user': {'id': 'u'},
              });
            }
            if (request.path == paths.refresh) {
              expect(request.headers['Authorization'], 'Bearer r1');
              return reply({'accessToken': 'a2', 'refreshToken': 'r2'});
            }
            return request.headers['Authorization'] == 'Bearer a1'
                ? reply(null, status: 401)
                : reply({'ok': true});
          }, paths: paths);
          addTearDown(api.dispose);
          final data = await api.signIn(signInBody);
          expect(data['user'], {'id': 'u'});
          expect(await api.request('/me'), {'ok': true});
          expect(seen, [
            'POST ${paths.signIn}',
            'GET /me',
            'POST ${paths.refresh}',
            'GET /me',
          ]);
          // No hard-coded refresh path: only the merchant config reaches /auth/refresh.
          expect(
            seen.any((p) => p == 'POST /auth/refresh'),
            paths == merchantPaths,
          );
          expect(store.value!.accessToken, 'a2');
          expect(store.value!.refreshToken, 'r2');
        },
      );
    }

    test('merchant logout presents the access token', () async {
      final store = stored('access', 'refresh');
      final api = client(store, (request) async {
        expect(request.path, '/auth/logout');
        expect(request.headers['Authorization'], 'Bearer access');
        return reply({'loggedOut': true});
      });
      await api.restore();
      await api.logout();
      expect(store.value, isNull);
      api.dispose();
    });

    test(
      'driver logout sends the refresh token and signals signedOut',
      () async {
        final ends = <SessionEndReason>[];
        final store = stored('access', 'refresh');
        final api = client(store, (request) async {
          expect(request.method, 'POST');
          expect(request.path, '/driver/auth/logout');
          expect(request.headers['Authorization'], 'Bearer refresh');
          return reply({'loggedOut': true});
        }, paths: driverPaths)..onSessionEnded = ends.add;
        await api.restore();
        await api.logout();
        expect(store.value, isNull);
        expect(ends, [SessionEndReason.signedOut]);
        api.dispose();
      },
    );

    test(
      'driver logout clears locally when the server says 401 or is unreachable',
      () async {
        for (final outcome in ['401', 'offline']) {
          final store = stored();
          final api = client(store, (request) async {
            if (outcome == 'offline') {
              throw DioException(
                requestOptions: request,
                type: DioExceptionType.connectionError,
              );
            }
            return failure(401);
          }, paths: driverPaths);
          await api.restore();
          await expectLater(api.logout(), throwsA(isA<ApiFailure>()));
          expect(store.value, isNull);
          expect(await api.restore(), isFalse);
          api.dispose();
        }
      },
    );

    test('paths must be absolute API paths', () {
      expect(
        () => AuthPaths(
          signIn: 'auth/signin',
          refresh: '/r',
          logout: '/l',
        ).validate(),
        throwsArgumentError,
      );
      expect(
        () => AuthPaths(
          signIn: '/s',
          refresh: 'https://x/r',
          logout: '/l',
        ).validate(),
        throwsArgumentError,
      );
    });
  });

  group('single-flight refresh', () {
    test(
      'five concurrent 401 reads share one refresh, then all replay',
      () async {
        var refreshes = 0;
        var reads = 0;
        final store = stored();
        final api = client(store, (request) async {
          if (request.path == '/driver/auth/refresh') {
            refreshes++;
            await Future<void>.delayed(const Duration(milliseconds: 15));
            return reply({'accessToken': 'new', 'refreshToken': 'next'});
          }
          reads++;
          return request.headers['Authorization'] == 'Bearer old'
              ? reply(null, status: 401)
              : reply({'ok': true});
        }, paths: driverPaths);
        await api.restore();
        final results = await Future.wait([
          for (var i = 0; i < 5; i++) api.request('/driver/auth/me'),
        ]);
        expect(results, everyElement({'ok': true}));
        expect(refreshes, 1);
        expect(reads, 10);
        expect(store.value!.refreshToken, 'next');
        api.dispose();
      },
    );

    test('a replayed read that is still 401 does not refresh again', () async {
      var refreshes = 0;
      final store = stored();
      final api = client(store, (request) async {
        if (request.path == '/auth/refresh') {
          refreshes++;
          return reply({'accessToken': 'new', 'refreshToken': 'next'});
        }
        return reply(null, status: 401);
      });
      await api.restore();
      await expectLater(
        api.request('/merchant/me'),
        throwsA(failureOf(FailureKind.unauthorized)),
      );
      expect(refreshes, 1);
      expect(store.value, isNull);
      api.dispose();
    });
  });

  group('OD-61 session ending', () {
    test(
      'refresh 401 ends the session: tokens cleared, expired reason',
      () async {
        final ends = <SessionEndReason>[];
        final paths = <String>[];
        final store = stored();
        final api = client(store, (request) async {
          paths.add(request.path);
          return failure(401);
        }, paths: driverPaths)..onSessionEnded = ends.add;
        await api.restore();
        await expectLater(
          api.request('/driver/auth/me'),
          throwsA(failureOf(FailureKind.unauthorized)),
        );
        expect(paths, ['/driver/auth/me', '/driver/auth/refresh']);
        expect(store.value, isNull);
        expect(ends, [SessionEndReason.expired]);
        expect(await api.restore(), isFalse);
        api.dispose();
      },
    );

    test(
      'refresh 403 token mismatch (replaced session) ends the session',
      () async {
        final ends = <SessionEndReason>[];
        final store = stored();
        final api = client(store, (request) async {
          if (request.path == '/driver/auth/refresh') {
            return failure(403, message: 'Access Denied: Token mismatch');
          }
          return failure(401);
        }, paths: driverPaths)..onSessionEnded = ends.add;
        await api.restore();
        await expectLater(
          api.request('/driver/auth/me'),
          throwsA(
            failureOf(FailureKind.unauthorized)
                .having((e) => e.status, 'status', 403),
          ),
        );
        expect(store.value, isNull);
        expect(ends, [SessionEndReason.expired]);
        api.dispose();
      },
    );

    test('403 on an ordinary call never ends the session', () async {
      final ends = <SessionEndReason>[];
      var refreshes = 0;
      final store = stored();
      final api = client(store, (request) async {
        if (request.path == '/driver/auth/refresh') refreshes++;
        return failure(403, code: 'DRIVER_OFFBOARDED');
      }, paths: driverPaths)..onSessionEnded = ends.add;
      await api.restore();
      for (final method in ['GET', 'POST']) {
        await expectLater(
          api.request('/driver/tasks', method: method),
          throwsA(
            failureOf(FailureKind.forbidden)
                .having((e) => e.code, 'code', 'DRIVER_OFFBOARDED'),
          ),
        );
      }
      expect(refreshes, 0);
      expect(store.value!.accessToken, 'old');
      expect(ends, isEmpty);
      api.dispose();
    });
  });

  group('error envelope', () {
    test('code is parsed when present and tolerated when absent', () async {
      final responses = <ResponseBody Function()>[
        () => failure(401, code: 'INVALID_CREDENTIALS'),
        () => failure(400, message: ['phone must be valid']),
        () => failure(409, code: 'REVISION_CONFLICT'),
        () => failure(409, code: 'not a code; drop it'),
        () => ResponseBody.fromString('<html>gateway</html>', 502),
      ];
      var i = 0;
      final api = client(
        MemoryTokens(),
        (_) async => responses[i++](),
        paths: driverPaths,
      );
      Future<ApiFailure> next(String path) async {
        try {
          await api.request(path, method: 'POST', authenticated: false);
        } on ApiFailure catch (e) {
          return e;
        }
        fail('expected a failure');
      }

      final credentials = await next('/driver/auth/signin');
      expect(
        (credentials.kind, credentials.status, credentials.code),
        (FailureKind.unauthorized, 401, 'INVALID_CREDENTIALS'),
      );
      final validation = await next('/driver/auth/signin');
      expect(
        (validation.kind, validation.code),
        (FailureKind.validation, null),
      );
      final conflict = await next('/driver/parcels/p/delivered');
      expect(
        (conflict.kind, conflict.code),
        (FailureKind.conflict, 'REVISION_CONFLICT'),
      );
      final malformed = await next('/driver/parcels/p/delivered');
      expect(malformed.code, isNull);
      final gateway = await next('/driver/tasks');
      expect(
        (gateway.kind, gateway.status, gateway.code),
        (FailureKind.server, 502, null),
      );
      api.dispose();
    });

    test(
      '429 is rate limited with retryAfterSeconds from body or header',
      () async {
        final responses = <ResponseBody Function()>[
          () => failure(
            429,
            code: 'RATE_LIMITED',
            retryAfterSeconds: 120,
            headers: {
              'retry-after': ['120'],
            },
          ),
          () => failure(
            429,
            headers: {
              'retry-after': ['45'],
            },
          ),
          () => failure(429, retryAfterSeconds: 0),
          () => failure(429, retryAfterSeconds: 999999),
        ];
        var i = 0;
        final api = client(
          MemoryTokens(),
          (_) async => responses[i++](),
          paths: driverPaths,
        );
        final seen = <(FailureKind, String?, int?)>[];
        for (var n = 0; n < responses.length; n++) {
          try {
            await api.request(
              '/driver/auth/signin',
              method: 'POST',
              authenticated: false,
            );
          } on ApiFailure catch (e) {
            seen.add((e.kind, e.code, e.retryAfterSeconds));
          }
        }
        expect(seen, [
          (FailureKind.rateLimited, 'RATE_LIMITED', 120),
          (FailureKind.rateLimited, null, 45),
          (FailureKind.rateLimited, null, null),
          (FailureKind.rateLimited, null, null),
        ]);
        api.dispose();
      },
    );
  });

  test('tokens are strictly parsed', () {
    expect(
      () => Tokens.fromJson({'accessToken': 42, 'refreshToken': 'x'}),
      throwsFormatException,
    );
    expect(
      () => Tokens.fromJson({'accessToken': '', 'refreshToken': 'x'}),
      throwsFormatException,
    );
    expect(
      Tokens.fromJson({'accessToken': 'a', 'refreshToken': 'r', 'user': {}})
          .refreshToken,
      'r',
    );
  });
}
