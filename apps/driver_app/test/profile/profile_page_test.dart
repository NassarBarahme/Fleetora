import 'dart:async';

import 'package:fleetora_core/fleetora_core.dart';
import 'package:fleetora_driver/app/localization/locale_state.dart';
import 'package:fleetora_driver/core/app_info/app_version.dart';
import 'package:fleetora_driver/core/widgets/layout.dart';
import 'package:fleetora_driver/features/location/sharing_controller.dart';
import 'package:fleetora_driver/core/widgets/surfaces.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/misc.dart' show Override;
import 'package:flutter_test/flutter_test.dart';

import '../location/location_fakes.dart';
import '../support/fakes.dart';
import '../support/task_fixtures.dart';
import '../support/ui.dart';

/// OD-166 Profile: a header card (initials, name, phone, account status),
/// the Location section (the same sharing state as the Tasks strip), the
/// App section (language, version) and Log out, confirmed first.
void main() {
  late FakeBackend backend;
  late SharingServer server;
  late SharingHarness harness;

  setUp(() {
    backend = FakeBackend();
    server = SharingServer(backend)..install();
    harness = SharingHarness();
  });

  Future<ProviderContainer> openProfile(
    WidgetTester tester, {
    bool suspended = false,
    Locale locale = const Locale('en'),
    List<Override> extra = const [],
  }) async {
    tester.view.physicalSize = const Size(1080, 4800);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    backend
      ..on(
        'GET /driver/auth/me',
        (_) => ok(me(suspended: suspended, name: 'محمود دويكات')),
      )
      ..on('GET /driver/tasks', serveTasks([taskJson(1)]))
      ..on('POST /driver/auth/logout', (_) => ok({'loggedOut': true}));
    final container = await pumpApp(
      tester,
      backend,
      MemoryTokens(Tokens.fromJson(tokenPair('1'))),
      locale: locale,
      overrides: [...harness.overrides, ...extra],
    );
    await tester.tap(find.byKey(const Key('shell.nav.3')));
    await tester.pumpAndSettle();
    return container;
  }

  group('initialsOf', () {
    test('first letters of the first and last words', () {
      expect(initialsOf('Sami Khalil'), 'SK');
      expect(initialsOf('  rana  '), 'R');
      expect(initialsOf('Abd al Rahman Odeh'), 'AO');
      expect(initialsOf(''), '');
    });

    test('Arabic initials stay apart, never joined', () {
      expect(initialsOf('محمود دويكات'), 'م د');
      expect(initialsOf('تسنيم'), 'ت');
    });
  });

  testWidgets('header: initials avatar, name, phone LTR, active status as '
      'dot and text', (tester) async {
    await openProfile(tester);
    final header = find.byKey(const Key('profile.header'));
    expect(
      find.descendant(of: header, matching: find.text('م د')),
      findsOneWidget,
    );
    final avatar = tester.getSize(find.byKey(const Key('profile.avatar')));
    expect(avatar, const Size(56, 56));
    final name = tester.widget<Text>(find.byKey(const Key('profile.name')));
    expect(name.style?.fontSize, 20);
    expect(name.style?.fontWeight, FontWeight.w600);
    expect(
      tester.widget<Text>(find.text('059 910 0202')).textDirection,
      TextDirection.ltr,
    );
    final status = tester.widget<StatusLine>(
      find.byKey(const Key('profile.status')),
    );
    expect(status.status, 'ACTIVE');
    expect(status.label, 'Active');
    // No box around the header (one header per screen, no card in a card).
    expect(
      find.ancestor(of: header, matching: find.byType(Card)),
      findsNothing,
    );
  });

  testWidgets('a suspended driver: the suspended status in words; Start '
      'sharing is disabled with the reason', (tester) async {
    await openProfile(tester, suspended: true);
    final status = tester.widget<StatusLine>(
      find.byKey(const Key('profile.status')),
    );
    expect(status.status, 'SUSPENDED');
    expect(status.label, 'Suspended');
    expect(
      tester
          .widget<FleetoraButton>(find.byKey(const Key('sharing.start')))
          .onPressed,
      isNull,
    );
    expect(find.byKey(const Key('sharing.suspendedReason')), findsOneWidget);
  });

  testWidgets('location card: Off badge and a navy Start sharing; On badge '
      'and an outlined Stop sharing, 48dp and full width', (tester) async {
    await openProfile(tester);
    expect(find.text('Location sharing'), findsOneWidget);
    expect(find.text('Off'), findsOneWidget);
    final start = tester.widget<FleetoraButton>(
      find.byKey(const Key('sharing.start')),
    );
    expect(start.label, 'Start sharing');
    expect(start.variant, FleetoraButtonVariant.navy);
    expect(start.expand, isTrue);
    expect(
      tester.getSize(find.byKey(const Key('sharing.start'))).height,
      greaterThanOrEqualTo(48),
    );
    // The same state as the Tasks strip (one source of truth).
    server
      ..sharing = true
      ..sessionId = 'session-1'
      ..revision = 1;
    final container = ProviderScope.containerOf(
      tester.element(find.byKey(const Key('profile.header'))),
    );
    // Driven by the test's frames (the client's timers are fake here).
    unawaited(container.read(sharingProvider.notifier).restore());
    await tester.pumpAndSettle();
    expect(find.text('On'), findsOneWidget);
    final stop = tester.widget<FleetoraButton>(
      find.byKey(const Key('sharing.stop')),
    );
    expect(stop.label, 'Stop sharing');
    expect(stop.variant, FleetoraButtonVariant.outline);
  });

  testWidgets('App section: the language row switches the language and shows '
      'the current one; the version row shows version and build', (
    tester,
  ) async {
    final container = await openProfile(
      tester,
      extra: [appVersionProvider.overrideWith((ref) async => '0.1.0 (1)')],
    );
    final language = find.byKey(const Key('profile.language'));
    expect(
      find.descendant(of: language, matching: find.text('English')),
      findsOneWidget,
    );
    expect(tester.getSize(language).height, greaterThanOrEqualTo(48));
    expect(
      tester
          .widget<SelectableText>(find.byKey(const Key('profile.version')))
          .data,
      '0.1.0 (1)',
    );
    await tester.tap(language);
    await tester.pumpAndSettle();
    expect(container.read(localeProvider).languageCode, 'ar');
    expect(find.text('العربية'), findsWidgets);
    expect(find.text('اللغة'), findsOneWidget);
  });

  testWidgets('the version comes from the app_info channel', (tester) async {
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      appInfoChannel,
      (call) async =>
          call.method == 'version' ? {'name': '1.2.3', 'build': 45} : null,
    );
    addTearDown(
      () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        appInfoChannel,
        null,
      ),
    );
    await openProfile(tester);
    expect(
      tester
          .widget<SelectableText>(find.byKey(const Key('profile.version')))
          .data,
      '1.2.3 (45)',
    );
  });

  testWidgets('Log out: an outlined danger button that asks first; Cancel '
      'keeps the session, Log out ends it', (tester) async {
    await openProfile(tester);
    final button = tester.widget<FleetoraButton>(
      find.byKey(const Key('profile.signOut')),
    );
    expect(button.variant, FleetoraButtonVariant.dangerOutline);
    expect(button.icon, Icons.logout_outlined);
    expect(button.expand, isTrue);
    await signOutFromProfile(tester, confirm: false);
    expect(backend.paths, isNot(contains('POST /driver/auth/logout')));
    expect(find.byKey(const Key('profile.header')), findsOneWidget);
    await signOutFromProfile(tester);
    expect(backend.paths, contains('POST /driver/auth/logout'));
    expect(find.text('Driver sign in'), findsOneWidget);
  });

  for (final code in ['ar', 'en']) {
    testWidgets('$code at 360dp and 200% text: no overflow', (tester) async {
      tester.platformDispatcher.textScaleFactorTestValue = 2;
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      await openProfile(tester, locale: Locale(code));
      tester.view.physicalSize = const Size(1080, 2400);
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      await signOutFromProfile(
        tester,
        confirm: false,
        label: code == 'ar' ? 'تسجيل الخروج' : 'Log out',
        cancel: code == 'ar' ? 'إلغاء' : 'Cancel',
      );
      expect(tester.takeException(), isNull);
    });
  }
}
