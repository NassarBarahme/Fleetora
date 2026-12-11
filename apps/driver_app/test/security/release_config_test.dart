import 'package:dio/dio.dart';
import 'package:fleetora_core/fleetora_core.dart';
import 'package:fleetora_driver/app/app.dart';
import 'package:fleetora_driver/app/localization/generated/app_localizations.dart';
import 'package:fleetora_driver/app/localization/locale_state.dart';
import 'package:fleetora_driver/core/networking/resilience.dart';
import 'package:fleetora_driver/core/session/driver_session.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/fakes.dart';

void main() {
  test('OD-162 the app client has no Dio logger', () {
    final container = ProviderContainer();
    addTearDown(container.dispose);
    final dio = container.read(Provider((ref) => driverDio(ref)));
    expect(dio.interceptors.whereType<LogInterceptor>(), isEmpty);
  });

  group('OD-162 API_BASE_URL guard', () {
    test('release accepts only https; debug keeps http for local use', () {
      expect(appConfigFrom('https://api.fleetora.example', release: true)?.apiBaseUrl, 'https://api.fleetora.example');
      for (final url in ['http://127.0.0.1:3001', 'http://api.fleetora.example', '', 'ftp://x', 'https://u:p@api.example']) {
        expect(appConfigFrom(url, release: true), isNull, reason: url);
      }
      expect(appConfigFrom('http://127.0.0.1:3001', release: false)?.apiBaseUrl, 'http://127.0.0.1:3001');
      expect(appConfigFrom('http://10.0.2.2:3001', release: false), isNotNull);
    });

    testWidgets('a refused URL shows the configuration error and sends nothing', (tester) async {
      final backend = FakeBackend();
      final container = ProviderContainer(
        overrides: [
          appConfigProvider.overrideWithValue(appConfigFrom('http://127.0.0.1:3001', release: true)),
          // Any request would reach the fake and be recorded.
          clientProvider.overrideWith(
            (ref) => testClient(backend, MemoryTokens(Tokens.fromJson(tokenPair('1')))),
          ),
        ],
      );
      addTearDown(container.dispose);
      container.read(localeProvider.notifier).set(const Locale('en'));
      await tester.pumpWidget(
        UncontrolledProviderScope(container: container, child: const FleetoraDriverApp()),
      );
      await tester.pumpAndSettle();
      expect(find.text('The app is not set up yet'), findsOneWidget);
      expect(backend.calls, isEmpty);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.pumpAndSettle();
      expect(backend.calls, isEmpty);
    });

    // OD-222: a staging or prod build made without its config file has an
    // empty API_BASE_URL; it must show the calm screen, not crash.
    for (final (url, locale, title, body) in [
      ('', const Locale('ar'), 'التطبيق غير مُعدّ بعد', 'تنقصها إعدادات الخادم'),
      ('', const Locale('en'), 'The app is not set up yet', 'missing its server settings'),
      ('not a url', const Locale('en'), 'The app is not set up yet', 'missing its server settings'),
      ('https://', const Locale('ar'), 'التطبيق غير مُعدّ بعد', 'تنقصها إعدادات الخادم'),
    ]) {
      testWidgets('release with API_BASE_URL "$url" (${locale.languageCode}): the calm configuration screen, no request', (
        tester,
      ) async {
        final backend = FakeBackend();
        final container = ProviderContainer(
          overrides: [
            appConfigProvider.overrideWithValue(appConfigFrom(url, release: true)),
            clientProvider.overrideWith(
              (ref) => testClient(backend, MemoryTokens(Tokens.fromJson(tokenPair('1')))),
            ),
          ],
        );
        addTearDown(container.dispose);
        container.read(localeProvider.notifier).set(locale);
        await tester.pumpWidget(
          UncontrolledProviderScope(container: container, child: const FleetoraDriverApp()),
        );
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
        expect(find.text(title), findsOneWidget);
        expect(find.textContaining(body), findsOneWidget);
        expect(backend.calls, isEmpty);
      });
    }

    testWidgets('the developer hint is shown outside release only', (tester) async {
      for (final release in [true, false]) {
        await tester.pumpWidget(
          ProviderScope(
            child: MaterialApp(
              locale: const Locale('en'),
              localizationsDelegates: AppLocalizations.localizationsDelegates,
              supportedLocales: AppLocalizations.supportedLocales,
              home: ConfigurationErrorPage(release: release),
            ),
          ),
        );
        await tester.pumpAndSettle();
        expect(
          find.byKey(const Key('configuration.developerHint')),
          release ? findsNothing : findsOneWidget,
          reason: 'release: $release',
        );
      }
    });
  });
}
