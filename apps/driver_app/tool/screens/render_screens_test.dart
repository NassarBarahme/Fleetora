// Renders the driver app's key screens to PNG files with the real fonts, at
// the owner's phone size (Samsung SM A06: 720x1600 px, 360x800 dp at 2x),
// for visual review. Not run by CI; nothing is written inside the repo.
//
//   flutter test tool/screens/render_screens_test.dart \
//     --dart-define=SHOTS_DIR=<folder outside the repo> --dart-define=SHOTS_TAG=after
import 'dart:io';
import 'dart:ui' as ui;

import 'package:fleetora_core/fleetora_core.dart';
import 'package:fleetora_driver/app/app.dart';
import 'package:fleetora_driver/app/localization/locale_state.dart';
import 'package:fleetora_driver/core/app_info/app_version.dart';
import 'package:fleetora_driver/core/maps_launcher.dart';
import 'package:fleetora_driver/features/app_config/app_config.dart';
import 'package:fleetora_driver/core/networking/resilience.dart';
import 'package:fleetora_driver/core/phone_launcher.dart';
import 'package:fleetora_driver/features/tasks/task_details_page.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/misc.dart' show Override;
import 'package:flutter_test/flutter_test.dart';

import '../../test/location/location_fakes.dart';
import '../../test/support/fakes.dart';
import '../../test/support/history_fixtures.dart';
import '../../test/support/task_fixtures.dart';

const _dir = String.fromEnvironment('SHOTS_DIR');
const _tag = String.fromEnvironment('SHOTS_TAG', defaultValue: 'shot');

Future<void> _loadFonts() async {
  final core = Directory('../../packages/fleetora_core/assets/fonts');
  for (final (family, prefix) in [
    ('packages/fleetora_core/Inter', 'Inter-'),
    ('packages/fleetora_core/NotoSansArabic', 'NotoSansArabic-'),
  ]) {
    final loader = FontLoader(family);
    for (final file in core.listSync().whereType<File>()) {
      final name = file.uri.pathSegments.last;
      if (name.startsWith(prefix) && name.endsWith('.ttf')) {
        loader.addFont(
          Future.value(ByteData.sublistView(file.readAsBytesSync())),
        );
      }
    }
    await loader.load();
  }
  final sdk =
      Platform.environment['FLUTTER_ROOT'] ??
      '${Platform.environment['LOCALAPPDATA']}/Fleetora/toolchains/flutter-sdk';
  final icons = File(
    '$sdk/bin/cache/artifacts/material_fonts/materialicons-regular.otf',
  );
  await (FontLoader('MaterialIcons')
        ..addFont(Future.value(ByteData.sublistView(icons.readAsBytesSync()))))
      .load();
}

final _shotKey = GlobalKey();

Future<void> _shot(WidgetTester tester, String name) async {
  await tester.pumpAndSettle();
  await tester.runAsync(() async {
    final boundary =
        _shotKey.currentContext!.findRenderObject()! as RenderRepaintBoundary;
    final image = await boundary.toImage(pixelRatio: 2);
    final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
    final file = File('$_dir/$_tag/$name.png');
    await file.parent.create(recursive: true);
    await file.writeAsBytes(bytes!.buffer.asUint8List());
  });
}

List<Map<String, Object?>> _tasks() => [
  taskJson(
    1,
    status: 'OUT_FOR_DELIVERY',
    priority: 'URGENT',
    amount: '480.00',
    recipientName: 'تسنيم مرعي',
  ),
  {
    ...taskJson(
      2,
      priority: 'HIGH',
      recipientName:
          'عبد الرحمن محمد أبو الهيجاء الطويل جدًا للاختبار في البطاقة',
    ),
    'trackingNumber': 'FL-D614F96025324A348B740B9CF4B2DA4B',
    'destinationLandmark': 'بجانب مسجد الحاج نمر',
  },
  {
    ...taskJson(3, status: 'FAILED_DELIVERY', amount: '5.250', currency: 'JOD'),
    'recipientPhone': null,
  },
  taskJson(4, amount: '0.00', recipientName: 'محمود دويكات'),
];

List<Map<String, Object?>> _history() => [
  historyJson(
    1,
    finalizedAt: '2026-12-11T09:12:00.000000Z',
    amount: '480.00',
    collected: '480.00',
    recipientName: 'تسنيم مرعي',
  ),
  historyJson(
    2,
    status: 'FAILED_DELIVERY',
    finalizedAt: '2026-12-11T07:40:00.000000Z',
    amount: '120.00',
    recipientName:
        'عبد الرحمن محمد أبو الهيجاء الطويل جدًا للاختبار في البطاقة',
    tracking: 'FL-D614F96025324A348B740B9CF4B2DA4B',
  ),
  historyJson(
    3,
    finalizedAt: '2026-12-10T21:30:00.000000Z',
    recipientName: 'محمود دويكات',
  ),
  historyJson(
    4,
    status: 'FAILED_DELIVERY',
    finalizedAt: '2026-12-08T12:00:00.000000Z',
    amount: '5.250',
    currency: 'JOD',
    reason: 'WRONG_ADDRESS',
  ),
];

class _Scene {
  _Scene(
    this.backend, {
    this.suspended = false,
    this.sharing = true,
    this.tasks,
    this.history,
    this.config,
  });
  final FakeBackend backend;
  final bool suspended;
  final bool sharing;
  final List<Map<String, Object?>>? tasks;
  final List<Map<String, Object?>>? history;
  final Map<String, Object?>? config;
  final harness = SharingHarness()..now = historyNow;

  List<Override> get sceneOverrides => [
    ...harness.overrides,
    mapsLauncherProvider.overrideWithValue((_) async => true),
    phoneLauncherProvider.overrideWithValue((_) async => true),
    // v1.1: an installed version for the gate (the harness fixes the clock).
    installedVersionProvider.overrideWith(
      (ref) async => (name: '0.1.0', build: '1'),
    ),
    // The MapLibre view needs a device: a token-coloured stand-in.
    pinMapBuilderProvider.overrideWithValue(
      (pin, label) => Container(
        height: 160,
        alignment: Alignment.center,
        color: FleetoraColors.primarySubtle,
        child: const Icon(Icons.location_on_outlined, size: 32),
      ),
    ),
  ];

  void install() {
    final server = SharingServer(backend)..install();
    if (sharing) {
      server
        ..sharing = true
        ..sessionId = 'session-1'
        ..revision = 1;
    }
    backend
      ..on(
        'GET /driver/auth/me',
        (_) => ok(me(suspended: suspended, name: 'محمود دويكات')),
      )
      ..on('GET /driver/tasks', serveTasks(tasks ?? _tasks()))
      ..on('GET /driver/tasks/history', serveHistory(history ?? _history()))
      ..on('GET /driver/summary/day', (_) => ok(daySummaryJson()))
      ..on('GET $appConfigPath', (_) => ok(config ?? appConfigJson()))
      ..on(
        'GET /driver/parcels/p-0001',
        (_) => ok({
          ...parcelJson(1, status: 'OUT_FOR_DELIVERY'),
          'recipientName': 'تسنيم مرعي',
          'amountToCollect': '480.00',
          'priority': 'URGENT',
          'destinationLandmark': 'مقابل مدرسة الملك طلال',
        }),
      );
  }
}

Future<ProviderContainer> _pump(
  WidgetTester tester,
  _Scene scene, {
  required Locale locale,
  required double scale,
}) async {
  tester.view.physicalSize = const Size(720, 1600);
  tester.view.devicePixelRatio = 2;
  tester.platformDispatcher.textScaleFactorTestValue = scale;
  addTearDown(tester.view.reset);
  addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
  scene.install();
  final container = testContainer(
    scene.backend,
    MemoryTokens(Tokens.fromJson(tokenPair('1'))),
    overrides: scene.sceneOverrides,
  );
  addTearDown(container.dispose);
  container.read(localeProvider.notifier).set(locale);
  await tester.pumpWidget(
    RepaintBoundary(
      key: _shotKey,
      child: UncontrolledProviderScope(
        container: container,
        child: const FleetoraDriverApp(),
      ),
    ),
  );
  await tester.pumpAndSettle();
  return container;
}

void main() {
  setUpAll(() async {
    if (_dir.isEmpty) fail('Pass --dart-define=SHOTS_DIR=<folder>');
    await _loadFonts();
  });

  for (final (code, scale) in const [
    ('ar', 1.0),
    ('ar', 1.3),
    ('ar', 2.0),
    ('en', 1.0),
    ('en', 1.3),
    ('en', 2.0),
  ]) {
    final locale = Locale(code);
    final suffix = '${code}_${scale.toString().replaceAll('.', '')}';
    final ar = code == 'ar';

    testWidgets('tasks $suffix', (tester) async {
      await _pump(tester, _Scene(FakeBackend()), locale: locale, scale: scale);
      await _shot(tester, 'tasks_$suffix');
    });

    testWidgets('details $suffix', (tester) async {
      await _pump(tester, _Scene(FakeBackend()), locale: locale, scale: scale);
      await tester.tap(find.byKey(const ValueKey('task.p-0001')));
      await _shot(tester, 'details_$suffix');
      await tester.fling(
        find
            .byWidgetPredicate(
              (w) => w is Scrollable && w.axisDirection == AxisDirection.down,
            )
            .last,
        const Offset(0, -4000),
        4000,
      );
      await _shot(tester, 'details_end_$suffix');
    });

    testWidgets('profile $suffix', (tester) async {
      await _pump(tester, _Scene(FakeBackend()), locale: locale, scale: scale);
      await tester.tap(find.text(ar ? 'الملف الشخصي' : 'Profile').last);
      await _shot(tester, 'profile_$suffix');
    });

    testWidgets('history $suffix', (tester) async {
      await _pump(tester, _Scene(FakeBackend()), locale: locale, scale: scale);
      await tester.tap(find.byKey(const Key('shell.nav.1')));
      await _shot(tester, 'history_$suffix');
      await tester.fling(
        find
            .byWidgetPredicate(
              (w) => w is Scrollable && w.axisDirection == AxisDirection.down,
            )
            .first,
        const Offset(0, -700),
        2000,
      );
      await _shot(tester, 'history_scrolled_$suffix');
    });

    testWidgets('history details $suffix', (tester) async {
      await _pump(tester, _Scene(FakeBackend()), locale: locale, scale: scale);
      await tester.tap(find.byKey(const Key('shell.nav.1')));
      await tester.pumpAndSettle();
      final item = find.byKey(const ValueKey('history.h-0002'));
      await tester.scrollUntilVisible(
        item,
        300,
        scrollable: find
            .byWidgetPredicate(
              (w) => w is Scrollable && w.axisDirection == AxisDirection.down,
            )
            .first,
      );
      await tester.tap(item);
      await _shot(tester, 'history_details_$suffix');
    });

    testWidgets('update gate $suffix', (tester) async {
      await _pump(
        tester,
        _Scene(FakeBackend(), config: appConfigJson(androidMin: '1.2.0')),
        locale: locale,
        scale: scale,
      );
      await _shot(tester, 'update_gate_$suffix');
    });

    testWidgets('cod off details $suffix', (tester) async {
      await _pump(
        tester,
        _Scene(FakeBackend(), config: appConfigJson(cod: false)),
        locale: locale,
        scale: scale,
      );
      await tester.tap(find.byKey(const ValueKey('task.p-0001')));
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(
        find.byKey(const Key('details.codDisabled')),
        300,
        scrollable: find
            .byWidgetPredicate(
              (w) => w is Scrollable && w.axisDirection == AxisDirection.down,
            )
            .last,
      );
      await _shot(tester, 'cod_off_$suffix');
    });

    if (scale != 1.0) continue;

    testWidgets('history empty $suffix', (tester) async {
      await _pump(
        tester,
        _Scene(FakeBackend(), history: const []),
        locale: locale,
        scale: scale,
      );
      await tester.tap(find.byKey(const Key('shell.nav.1')));
      await _shot(tester, 'history_empty_$suffix');
    });

    testWidgets('tasks search hint $suffix', (tester) async {
      await _pump(tester, _Scene(FakeBackend()), locale: locale, scale: scale);
      await tester.tap(find.byKey(const Key('tasks.searchToggle')));
      await tester.pumpAndSettle();
      await _shot(tester, 'tasks_search_open_$suffix');
      await tester.enterText(find.byKey(const Key('tasks.search')), 'ت');
      await _shot(tester, 'tasks_search_min_$suffix');
    });

    testWidgets('tasks sharing off $suffix', (tester) async {
      await _pump(
        tester,
        _Scene(FakeBackend(), sharing: false),
        locale: locale,
        scale: scale,
      );
      await _shot(tester, 'tasks_sharing_off_$suffix');
    });

    testWidgets('tasks filtered, empty, offline, search $suffix', (
      tester,
    ) async {
      final container = await _pump(
        tester,
        _Scene(FakeBackend()),
        locale: locale,
        scale: scale,
      );
      final filter = find.text(ar ? 'تعذّر' : 'Failed');
      final oldFilter = find.text(ar ? 'تعذر التسليم' : 'Delivery failed');
      await tester.tap(
        filter.evaluate().isNotEmpty ? filter.first : oldFilter.last,
      );
      await _shot(tester, 'tasks_filtered_$suffix');
      container.read(connectivityProvider.notifier).unreachable();
      await tester.pump();
      await _shot(tester, 'tasks_offline_$suffix');
      container.read(connectivityProvider.notifier).reachable();
      await tester.pumpAndSettle();
      final toggle = find.byKey(const Key('tasks.searchToggle'));
      if (toggle.evaluate().isNotEmpty) {
        await tester.tap(toggle);
        await tester.pumpAndSettle();
      }
      await tester.enterText(find.byKey(const Key('tasks.search')), 'تسنيم');
      await tester.pump(const Duration(milliseconds: 400));
      await _shot(tester, 'tasks_search_$suffix');
    });

    testWidgets('tasks empty $suffix', (tester) async {
      await _pump(
        tester,
        _Scene(FakeBackend(), tasks: const []),
        locale: locale,
        scale: scale,
      );
      await _shot(tester, 'tasks_empty_$suffix');
    });

    testWidgets('profile suspended $suffix', (tester) async {
      await _pump(
        tester,
        _Scene(FakeBackend(), suspended: true, sharing: false),
        locale: locale,
        scale: scale,
      );
      await tester.tap(find.text(ar ? 'الملف الشخصي' : 'Profile').last);
      await _shot(tester, 'profile_suspended_$suffix');
    });
  }
}
