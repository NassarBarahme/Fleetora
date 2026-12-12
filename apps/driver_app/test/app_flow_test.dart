import 'dart:async';

import 'package:dio/dio.dart';
import 'package:fleetora_core/fleetora_core.dart';
import 'package:fleetora_driver/app/app.dart';
import 'package:fleetora_driver/app/localization/locale_state.dart';
import 'package:fleetora_driver/features/tasks/data/tasks_repository.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:fleetora_driver/features/tasks/task_row.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/fakes.dart';
import 'support/ui.dart';
import 'support/task_fixtures.dart';

final phoneField = find.byKey(const Key('login.phone'));
final passwordField = find.byKey(const Key('login.password'));
final submitButton = find.byKey(const Key('login.submit'));

ResponseBody emptyTasks() =>
    ok({'items': <Object?>[], 'total': 0, 'page': 1, 'pageSize': 25});

bool submitEnabled(WidgetTester tester) =>
    tester
        .widget<FilledButton>(
          find.descendant(
            of: submitButton,
            matching: find.byType(FilledButton),
          ),
        )
        .onPressed !=
    null;

Future<void> fillAndSubmit(
  WidgetTester tester, {
  String phone = '059 910 0202',
  String password = 'Secret1',
}) async {
  await tester.enterText(phoneField, phone);
  await tester.enterText(passwordField, password);
  await tester.tap(submitButton);
}

void main() {
  late FakeBackend backend;
  setUp(
    () => backend = FakeBackend()..on('GET /driver/tasks', (_) => emptyTasks()),
  );

  group('sign-in', () {
    testWidgets('starts on sign-in when nothing is stored', (tester) async {
      await pumpApp(tester, backend, MemoryTokens());
      expect(find.text('Driver sign in'), findsOneWidget);
      expect(backend.calls, isEmpty);
    });

    testWidgets('requires both fields and a valid mobile number before calling '
        'the server', (tester) async {
      await pumpApp(tester, backend, MemoryTokens());
      await tester.tap(submitButton);
      await tester.pump();
      expect(find.text('Enter your phone number.'), findsOneWidget);
      expect(find.text('Enter your password.'), findsOneWidget);
      await fillAndSubmit(tester, phone: '12345');
      await tester.pump();
      expect(
        find.text('Enter a valid phone number, for example 059 123 4567.'),
        findsOneWidget,
      );
      expect(backend.calls, isEmpty);
    });

    testWidgets('shows progress while signing in, then opens the Tasks tab', (
      tester,
    ) async {
      final pending = Completer<ResponseBody>();
      backend
        ..on('POST /driver/auth/signin', (_) => pending.future)
        ..on('GET /driver/auth/me', (_) => ok(me()));
      final store = MemoryTokens();
      await pumpApp(tester, backend, store);
      await fillAndSubmit(tester);
      await tester.pump();
      expect(find.byType(CircularProgressIndicator), findsOneWidget);
      expect(submitEnabled(tester), isFalse);
      pending.complete(ok(tokenPair('1')));
      await tester.pumpAndSettle();
      // Home is the first tab.
      expect(
        find.text('No parcels are assigned to you right now'),
        findsOneWidget,
      );
      expect(find.text('Tasks'), findsWidgets);
      expect(find.text('Account'), findsWidgets);
      expect(store.value?.accessToken, 'access-1');
    });

    testWidgets('maps INVALID_CREDENTIALS without showing the server message', (
      tester,
    ) async {
      backend.on(
        'POST /driver/auth/signin',
        (_) => refuse(401, code: 'INVALID_CREDENTIALS'),
      );
      await pumpApp(tester, backend, MemoryTokens());
      await fillAndSubmit(tester);
      await tester.pumpAndSettle();
      expect(
        find.text('The phone number or password is incorrect.'),
        findsOneWidget,
      );
      expect(find.textContaining('Server message'), findsNothing);
      expect(
        find.text('Your session ended, please sign in again'),
        findsNothing,
      );
    });

    testWidgets('maps a network failure', (tester) async {
      backend.on('POST /driver/auth/signin', (_) => throw Exception('offline'));
      await pumpApp(tester, backend, MemoryTokens());
      await fillAndSubmit(tester);
      await tester.pumpAndSettle();
      expect(
        find.text(
          'Cannot reach the server. Check your connection and try again.',
        ),
        findsOneWidget,
      );
    });

    testWidgets('429 shows Retry-After, counts down and blocks resubmission', (
      tester,
    ) async {
      backend.on(
        'POST /driver/auth/signin',
        (_) => refuse(
          429,
          code: 'RATE_LIMITED',
          retryAfterSeconds: 3,
          headers: {
            'retry-after': ['3'],
          },
        ),
      );
      await pumpApp(tester, backend, MemoryTokens());
      await fillAndSubmit(tester);
      await tester.pumpAndSettle();
      expect(
        find.text('Too many attempts. Try again in 3 seconds.'),
        findsOneWidget,
      );
      expect(submitEnabled(tester), isFalse);
      await tester.pump(const Duration(seconds: 1));
      expect(
        find.text('Too many attempts. Try again in 2 seconds.'),
        findsOneWidget,
      );
      await tester.pump(const Duration(seconds: 2));
      expect(find.textContaining('Too many attempts'), findsNothing);
      expect(submitEnabled(tester), isTrue);
      expect(backend.calls, hasLength(1));
    });

    testWidgets('429 reads the Retry-After header when the body omits it', (
      tester,
    ) async {
      backend.on(
        'POST /driver/auth/signin',
        (_) => refuse(
          429,
          headers: {
            'retry-after': ['2'],
          },
        ),
      );
      await pumpApp(tester, backend, MemoryTokens());
      await fillAndSubmit(tester);
      await tester.pumpAndSettle();
      expect(
        find.text('Too many attempts. Try again in 2 seconds.'),
        findsOneWidget,
      );
      await tester.pump(const Duration(seconds: 2));
    });

    testWidgets('explains activation on the web; no in-app activation', (
      tester,
    ) async {
      await pumpApp(tester, backend, MemoryTokens());
      await tester.tap(find.text('First time? How to activate your account'));
      await tester.pumpAndSettle();
      expect(find.text('Activate your account'), findsOneWidget);
      expect(find.textContaining('48 hours'), findsOneWidget);
      expect(find.byType(TextField), findsNothing);
      await tester.tap(find.text('Back to sign in'));
      await tester.pumpAndSettle();
      expect(find.text('Driver sign in'), findsOneWidget);
      expect(backend.calls, isEmpty);
    });
  });

  group('session', () {
    testWidgets('restores the stored session into the shell', (tester) async {
      backend.on('GET /driver/auth/me', (_) => ok(me()));
      await pumpApp(
        tester,
        backend,
        MemoryTokens(Tokens.fromJson(tokenPair('1'))),
      );
      expect(
        find.text('No parcels are assigned to you right now'),
        findsOneWidget,
      );
    });

    testWidgets('an ended session (401, refresh 401) returns to sign-in with '
        'the OD-61 notice', (tester) async {
      backend
        ..on('GET /driver/auth/me', (_) => refuse(401))
        ..on('POST /driver/auth/refresh', (_) => refuse(401));
      final store = MemoryTokens(Tokens.fromJson(tokenPair('1')));
      await pumpApp(tester, backend, store);
      expect(find.text('Driver sign in'), findsOneWidget);
      expect(
        find.text('Your session ended, please sign in again'),
        findsOneWidget,
      );
      expect(store.value, isNull);
    });

    testWidgets('a replaced session (refresh 403 token mismatch) ends it', (
      tester,
    ) async {
      var expired = false;
      backend
        ..on('GET /driver/auth/me', (_) => ok(me()))
        ..on('GET /driver/tasks', (_) => expired ? refuse(401) : emptyTasks())
        ..on(
          'POST /driver/auth/refresh',
          (_) => refuse(403, message: 'Access Denied: Token mismatch'),
        );
      await pumpApp(
        tester,
        backend,
        MemoryTokens(Tokens.fromJson(tokenPair('1'))),
      );
      expired = true;
      await pullToRefresh(tester);
      await tester.pumpAndSettle();
      expect(
        find.text('Your session ended, please sign in again'),
        findsOneWidget,
      );
    });

    testWidgets('a 403 on a read does not sign the driver out', (tester) async {
      backend
        ..on('GET /driver/auth/me', (_) => ok(me()))
        ..on('GET /driver/tasks', (_) => refuse(403, code: 'DRIVER_REQUIRED'));
      final store = MemoryTokens(Tokens.fromJson(tokenPair('1')));
      await pumpApp(tester, backend, store);
      expect(
        find.text('This account cannot use the driver app.'),
        findsOneWidget,
      );
      expect(find.text('Driver sign in'), findsNothing);
      expect(store.value, isNotNull);
    });

    testWidgets('sign out from Profile sends the refresh token and shows no '
        'session-ended notice', (tester) async {
      backend
        ..on('GET /driver/auth/me', (_) => ok(me()))
        ..on('POST /driver/auth/logout', (_) => ok({'loggedOut': true}));
      final store = MemoryTokens(Tokens.fromJson(tokenPair('1')));
      await pumpApp(tester, backend, store);
      await signOutFromProfile(tester);
      expect(backend.calls.last.path, '/driver/auth/logout');
      expect(backend.calls.last.bearer, 'refresh-1');
      expect(find.text('Driver sign in'), findsOneWidget);
      expect(
        find.text('Your session ended, please sign in again'),
        findsNothing,
      );
      expect(store.value, isNull);
    });
  });

  group('account states', () {
    testWidgets('an offboarded driver sees only the closed-account screen', (
      tester,
    ) async {
      backend
        ..on('GET /driver/auth/me', (_) => ok(me(offboarded: true)))
        ..on('POST /driver/auth/logout', (_) => ok({'loggedOut': true}));
      await pumpApp(
        tester,
        backend,
        MemoryTokens(Tokens.fromJson(tokenPair('1'))),
      );
      expect(find.text('Your account is no longer active'), findsOneWidget);
      expect(find.byKey(const Key('shell.nav')), findsNothing);
      expect(backend.paths, isNot(contains('GET /driver/tasks')));
      await tester.tap(find.text('Log out'));
      await tester.pumpAndSettle();
      expect(find.text('Driver sign in'), findsOneWidget);
    });

    testWidgets('DRIVER_OFFBOARDED on tasks reloads the identity and closes '
        'the app', (tester) async {
      var offboarded = false;
      backend
        ..on('GET /driver/auth/me', (_) => ok(me(offboarded: offboarded)))
        ..on('GET /driver/tasks', (_) {
          offboarded = true;
          return refuse(403, code: 'DRIVER_OFFBOARDED');
        });
      await pumpApp(
        tester,
        backend,
        MemoryTokens(Tokens.fromJson(tokenPair('1'))),
      );
      expect(find.text('Your account is no longer active'), findsOneWidget);
    });

    testWidgets('a suspended driver keeps the app with a read-only banner', (
      tester,
    ) async {
      backend.on('GET /driver/auth/me', (_) => ok(me(suspended: true)));
      await pumpApp(
        tester,
        backend,
        MemoryTokens(Tokens.fromJson(tokenPair('1'))),
      );
      expect(find.textContaining('Your account is suspended.'), findsOneWidget);
      expect(find.byKey(const Key('shell.nav')), findsOneWidget);
    });
  });

  group('loading and fonts', () {
    testWidgets('restoring the session announces loading politely', (
      tester,
    ) async {
      final semantics = tester.ensureSemantics();
      final pending = Completer<ResponseBody>();
      backend.on('GET /driver/auth/me', (_) => pending.future);
      final container = testContainer(
        backend,
        MemoryTokens(Tokens.fromJson(tokenPair('1'))),
      );
      addTearDown(container.dispose);
      container.read(localeProvider.notifier).set(const Locale('en'));
      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: container,
          child: const FleetoraDriverApp(),
        ),
      );
      await tester.pump();
      await tester.pump();
      expect(
        tester.getSemantics(find.byType(LoadingState)),
        isSemantics(label: 'Loading…', isLiveRegion: true),
      );
      pending.complete(ok(me()));
      await tester.pumpAndSettle();
      semantics.dispose();
    });

    testWidgets('loading tasks shows the Loading state, never Empty', (
      tester,
    ) async {
      final pending = Completer<ResponseBody>();
      backend
        ..on('GET /driver/auth/me', (_) => ok(me()))
        // The All list read waits; the summary's 1-item reads (OD-154) and
        // Home's out-for-delivery read answer.
        ..on(
          'GET /driver/tasks',
          (call) =>
              call.query['pageSize'] == '1' || call.query.containsKey('status')
              ? pageResponse(const <Map<String, Object?>>[], 1, 1)
              : pending.future,
        );
      await pumpApp(
        tester,
        backend,
        MemoryTokens(Tokens.fromJson(tokenPair('1'))),
        settle: false,
      );
      // Pump frames until Home is up: skeletons, announced once as
      // loading (OD-166).
      final tasksLoading = find.byKey(const Key('home.skeletons'));
      for (var i = 0; i < 20 && tasksLoading.evaluate().isEmpty; i++) {
        await tester.pump(const Duration(milliseconds: 50));
      }
      await tester.pump(const Duration(milliseconds: 50));
      expect(tasksLoading, findsOneWidget);
      expect(find.bySemanticsLabel('Loading your tasks…'), findsOneWidget);
      expect(find.byType(EmptyState), findsNothing);
      pending.complete(emptyTasks());
      await tester.pumpAndSettle();
      expect(find.byType(EmptyState), findsOneWidget);
    });

    testWidgets('a failed fetch is an Error state, never Empty', (
      tester,
    ) async {
      backend
        ..on('GET /driver/auth/me', (_) => ok(me()))
        ..on('GET /driver/tasks', (_) => refuse(404));
      await pumpApp(
        tester,
        backend,
        MemoryTokens(Tokens.fromJson(tokenPair('1'))),
      );
      expect(find.byType(ErrorState), findsOneWidget);
      expect(find.byType(EmptyState), findsNothing);
      expect(find.text('Try again'), findsOneWidget);
    });

    for (final (code, family) in [
      ('en', 'packages/fleetora_core/Inter'),
      ('ar', 'packages/fleetora_core/NotoSansArabic'),
    ]) {
      testWidgets('$code uses the bundled $family', (tester) async {
        await pumpApp(tester, backend, MemoryTokens(), locale: Locale(code));
        final theme = Theme.of(
          tester.element(find.byKey(const Key('login.phone'))),
        );
        expect(theme.textTheme.bodyMedium?.fontFamily, family);
      });
    }
  });

  testWidgets('task cards lay out in Arabic at 200% text without overflow', (
    tester,
  ) async {
    tester.platformDispatcher.textScaleFactorTestValue = 2;
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    tester.view.physicalSize = const Size(1080, 2400);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    backend.on('GET /driver/auth/me', (_) => ok(me()));
    await pumpApp(
      tester,
      backend,
      MemoryTokens(Tokens.fromJson(tokenPair('1'))),
      locale: const Locale('ar'),
      tasksSource: TasksSource.mock,
    );
    expect(tester.takeException(), isNull);
    await openTasksTab(tester);
    // The filter chip carries the same label; check the row's status text.
    expect(
      find.descendant(
        of: find.byType(TaskRow),
        matching: find.text('مسند إلى سائق'),
      ),
      findsWidgets,
    );
    expect(tester.takeException(), isNull);
    await tester.scrollUntilVisible(
      // The failed sample task's badge (the filter chip and the summary
      // carry the same label).
      find.descendant(
        of: find.byKey(
          const ValueKey('task.00000000-0000-4000-8000-000000000003'),
        ),
        matching: find.text('تعذر التسليم'),
      ),
      300,
      // The vertical list; the chips and the search field scroll too.
      scrollable: find.byWidgetPredicate(
        (w) => w is Scrollable && w.axisDirection == AxisDirection.down,
      ),
    );
    expect(tester.takeException(), isNull);
  });

  group('shell', () {
    testWidgets('mock tasks render badges, money and dates via the core '
        'formatters, marked as sample data', (tester) async {
      // A tall phone: the summary and search sit above the cards (OD-154).
      tester.view.physicalSize = const Size(1080, 4800);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
      backend.on('GET /driver/auth/me', (_) => ok(me()));
      await pumpApp(
        tester,
        backend,
        MemoryTokens(Tokens.fromJson(tokenPair('1'))),
        tasksSource: TasksSource.mock,
      );
      await openTasksTab(tester);
      expect(backend.paths, isNot(contains('GET /driver/tasks')));
      expect(find.text('Sample data — not real tasks.'), findsOneWidget);
      // OD-136 server order in the mock: URGENT first, then HIGH.
      final urgent = find.byKey(
        const ValueKey('task.00000000-0000-4000-8000-000000000001'),
      );
      final high = find.byKey(
        const ValueKey('task.00000000-0000-4000-8000-000000000003'),
      );
      expect(
        tester.getTopLeft(urgent).dy,
        lessThan(tester.getTopLeft(high).dy),
      );
      // The web glossary labels (OD-125) in words on the rows.
      for (final (card, label) in [
        (urgent, 'Assigned to driver'),
        (urgent, 'Urgent'),
        (high, 'Delivery failed'),
        (high, 'High'),
      ]) {
        expect(
          find.descendant(of: card, matching: find.text(label)),
          findsOneWidget,
          reason: label,
        );
      }
      expect(
        find.descendant(of: urgent, matching: find.text('12.50 ₪')),
        findsOneWidget,
      );
      expect(
        find.descendant(of: high, matching: find.text('5.250 JOD')),
        findsOneWidget,
      );
      expect(
        find.descendant(
          of: urgent,
          matching: find.text('Scheduled: 07/12/2026, 12:00 PM'),
        ),
        findsOneWidget,
      );
      expect(
        tester.widget<Text>(find.text('12.50 ₪')).textDirection,
        TextDirection.ltr,
      );
    });

    testWidgets('RTL smoke: Arabic lays out right-to-left, phones stay LTR', (
      tester,
    ) async {
      backend.on('GET /driver/auth/me', (_) => ok(me()));
      await pumpApp(
        tester,
        backend,
        MemoryTokens(),
        locale: const Locale('ar'),
      );
      expect(find.text('تسجيل دخول السائق'), findsOneWidget);
      expect(
        Directionality.of(tester.element(find.text('تسجيل دخول السائق'))),
        TextDirection.rtl,
      );
      final phoneInput = tester.widget<TextField>(
        find.descendant(of: phoneField, matching: find.byType(TextField)),
      );
      expect(phoneInput.textDirection, TextDirection.ltr);

      backend.on('POST /driver/auth/signin', (_) => ok(tokenPair('1')));
      await fillAndSubmit(tester);
      await tester.pumpAndSettle();
      await tester.tap(find.text('حسابي').last);
      await tester.pumpAndSettle();
      final phone = tester.widget<Text>(find.text('059 910 0202'));
      expect(phone.textDirection, TextDirection.ltr);
      expect(
        Directionality.of(tester.element(find.text('059 910 0202'))),
        TextDirection.rtl,
      );
      expect(tester.takeException(), isNull);
    });

    testWidgets('the language toggle switches to Arabic', (tester) async {
      await pumpApp(tester, backend, MemoryTokens());
      await tester.tap(find.text('العربية'));
      await tester.pumpAndSettle();
      expect(find.text('تسجيل دخول السائق'), findsOneWidget);
    });
  });
}
