// Renders the driver app's key screens to PNG files with the real fonts, at
// the owner's phone size (Samsung SM A06: 720x1600 px, 360x800 dp at 2x),
// for visual review. Not run by CI; nothing is written inside the repo.
//
//   flutter test tool/screens/render_screens_test.dart \
//     --dart-define=SHOTS_DIR=<folder outside the repo> --dart-define=SHOTS_TAG=after
import 'dart:async';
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
import 'package:go_router/go_router.dart';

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
  // Let in-memory images (the proof photo) finish decoding before the shot.
  await tester.runAsync(
    () => Future<void>.delayed(const Duration(milliseconds: 150)),
  );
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
    recipientName: 'ØªØ³Ù†ÙŠÙ… Ù…Ø±Ø¹ÙŠ',
  ),
  {
    ...taskJson(
      2,
      priority: 'HIGH',
      recipientName:
          'Ø¹Ø¨Ø¯ Ø§Ù„Ø±Ø­Ù…Ù† Ù…Ø­Ù…Ø¯ Ø£Ø¨Ùˆ Ø§Ù„Ù‡ÙŠØ¬Ø§Ø¡ Ø§Ù„Ø·ÙˆÙŠÙ„ Ø¬Ø¯Ù‹Ø§ Ù„Ù„Ø§Ø®ØªØ¨Ø§Ø± ÙÙŠ Ø§Ù„Ø¨Ø·Ø§Ù‚Ø©',
    ),
    'trackingNumber': 'FL-D614F96025324A348B740B9CF4B2DA4B',
    'destinationLandmark': 'Ø¨Ø¬Ø§Ù†Ø¨ Ù…Ø³Ø¬Ø¯ Ø§Ù„Ø­Ø§Ø¬ Ù†Ù…Ø±',
  },
  {
    ...taskJson(3, status: 'FAILED_DELIVERY', amount: '5.250', currency: 'JOD'),
    'recipientPhone': null,
  },
  taskJson(4, amount: '0.00', recipientName: 'Ù…Ø­Ù…ÙˆØ¯ Ø¯ÙˆÙŠÙƒØ§Øª'),
];

List<Map<String, Object?>> _history() => [
  historyJson(
    1,
    finalizedAt: '2026-12-11T09:12:00.000000Z',
    amount: '480.00',
    collected: '480.00',
    recipientName: 'ØªØ³Ù†ÙŠÙ… Ù…Ø±Ø¹ÙŠ',
  ),
  historyJson(
    2,
    status: 'FAILED_DELIVERY',
    finalizedAt: '2026-12-11T07:40:00.000000Z',
    amount: '120.00',
    recipientName:
        'Ø¹Ø¨Ø¯ Ø§Ù„Ø±Ø­Ù…Ù† Ù…Ø­Ù…Ø¯ Ø£Ø¨Ùˆ Ø§Ù„Ù‡ÙŠØ¬Ø§Ø¡ Ø§Ù„Ø·ÙˆÙŠÙ„ Ø¬Ø¯Ù‹Ø§ Ù„Ù„Ø§Ø®ØªØ¨Ø§Ø± ÙÙŠ Ø§Ù„Ø¨Ø·Ø§Ù‚Ø©',
    tracking: 'FL-D614F96025324A348B740B9CF4B2DA4B',
  ),
  historyJson(
    3,
    finalizedAt: '2026-12-10T21:30:00.000000Z',
    recipientName: 'Ù…Ø­Ù…ÙˆØ¯ Ø¯ÙˆÙŠÙƒØ§Øª',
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

List<Map<String, Object?>> _pending() => [
  {
    'parcelId': 'p-0002',
    'trackingNumber': '5448604107',
    'status': 'ASSIGNED',
    'priority': 'URGENT',
    'recipientName':
        'Ø¹Ø¨Ø¯ Ø§Ù„Ø±Ø­Ù…Ù† Ù…Ø­Ù…Ø¯ Ø£Ø¨Ùˆ Ø§Ù„Ù‡ÙŠØ¬Ø§Ø¡ Ø§Ù„Ø·ÙˆÙŠÙ„ Ø¬Ø¯Ù‹Ø§ Ù„Ù„Ø§Ø®ØªØ¨Ø§Ø± ÙÙŠ Ø§Ù„Ø¨Ø·Ø§Ù‚Ø©',
    'destinationLocality': 'Ù†Ø§Ø¨Ù„Ø³',
    'destinationArea': 'Ø±ÙÙŠØ¯ÙŠØ§',
    'pieces': 1,
    'revision': 1,
  },
  {
    'parcelId': 'p-0004',
    'trackingNumber': 'FL-D614F96025324A348B740B9CF4B2DA4B',
    'status': 'ASSIGNED',
    'priority': 'NORMAL',
    'recipientName': 'Ù…Ø­Ù…ÙˆØ¯ Ø¯ÙˆÙŠÙƒØ§Øª',
    'destinationLocality': 'Ø¬Ù†ÙŠÙ†',
    'destinationArea': 'Ø§Ù„Ù…Ø±ÙƒØ²',
    'pieces': 2,
    'revision': 1,
  },
  {
    'parcelId': 'p-0005',
    'trackingNumber': '1234567897',
    'status': 'FAILED_DELIVERY',
    'priority': 'NORMAL',
    'recipientName': 'ØªØ³Ù†ÙŠÙ… Ù…Ø±Ø¹ÙŠ',
    'destinationLocality': 'Ø·ÙˆÙ„ÙƒØ±Ù…',
    'destinationArea': null,
    'pieces': 1,
    'revision': 2,
  },
];

class _Scene {
  _Scene(
    this.backend, {
    this.suspended = false,
    this.sharing = true,
    this.tasks,
    this.custody,
  });
  final FakeBackend backend;
  final bool suspended;
  final bool sharing;
  final List<Map<String, Object?>>? tasks;
  final List<Map<String, Object?>>? custody;
  final held = <Object?>{};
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
        (_) => ok(me(suspended: suspended, name: 'Ù…Ø­Ù…ÙˆØ¯ Ø¯ÙˆÙŠÙƒØ§Øª')),
      )
      ..on('GET /driver/tasks', serveTasks(tasks ?? _tasks()))
      ..on('GET /driver/tasks/history', serveHistory(_history()))
      ..on('GET /driver/summary/day', (_) => ok(daySummaryJson()))
      ..on('GET $appConfigPath', (_) => ok(appConfigJson()))
      // OD-233: three parcels wait for receipt, one with a long FL- number.
      ..on('GET /driver/custody/pending', (_) {
        final items = [
          for (final item in custody ?? _pending())
            if (!held.contains(item['trackingNumber'])) item,
        ];
        return ok({
          'items': items,
          'total': items.length,
          'page': 1,
          'pageSize': 100,
        });
      })
      ..on('POST /driver/custody/confirm-batch', (call) {
        final items = ((call.body! as Map)['items']! as List)
            .cast<Map<String, Object?>>();
        for (final (i, item) in items.indexed) {
          if (i % 4 == 0 || i % 4 == 3) held.add(item['trackingNumber']);
        }
        return ok({
          'results': [
            for (final (i, item) in items.indexed)
              {
                'trackingNumber': item['trackingNumber'],
                'result': const [
                  'CONFIRMED',
                  'NOT_FOUND_OR_NOT_YOURS',
                  'NOT_READY',
                  'ALREADY_CONFIRMED',
                ][i % 4],
                'parcelId': null,
                'revision': null,
              },
          ],
          'confirmed': 1,
        });
      })
      ..on(
        'GET /driver/parcels/p-0002',
        (_) => ok({
          ...parcelJson(2, status: 'ASSIGNED', latitude: null, longitude: null),
          'recipientName': 'Ø¹Ø¨Ø¯ Ø§Ù„Ø±Ø­Ù…Ù† Ù…Ø­Ù…Ø¯ Ø£Ø¨Ùˆ Ø§Ù„Ù‡ÙŠØ¬Ø§Ø¡',
          'trackingNumber': 'FL-D614F96025324A348B740B9CF4B2DA4B',
          'amountToCollect': '0.00',
          'attempts': const <Object>[],
        }),
      )
      ..on(
        'GET /driver/parcels/p-0003',
        (_) => ok({
          ...parcelJson(3, status: 'FAILED_DELIVERY'),
          'recipientName': 'Ù…Ø­Ù…ÙˆØ¯ Ø¯ÙˆÙŠÙƒØ§Øª',
          'amountToCollect': '5.250',
          'currency': 'JOD',
        }),
      )
      ..on(
        'GET /driver/parcels/p-0009',
        (_) => ok({
          ...parcelJson(9, status: 'DELIVERED', latitude: null, longitude: null),
          'recipientName': 'ØªØ³Ù†ÙŠÙ… Ù…Ø±Ø¹ÙŠ',
          'amountToCollect': '0.00',
          'deliveryProof': {
            'recipientName': 'ØªØ³Ù†ÙŠÙ…',
            'recordedAt': '2026-12-11T09:12:00.000Z',
            'photo': true,
          },
        }),
      )
      ..on(
        'GET /driver/parcels/p-0001',
        (_) => ok({
          ...parcelJson(1, status: 'OUT_FOR_DELIVERY'),
          'recipientName': 'ØªØ³Ù†ÙŠÙ… Ù…Ø±Ø¹ÙŠ',
          'amountToCollect': '480.00',
          'priority': 'URGENT',
          'destinationLandmark': 'Ù…Ù‚Ø§Ø¨Ù„ Ù…Ø¯Ø±Ø³Ø© Ø§Ù„Ù…Ù„Ùƒ Ø·Ù„Ø§Ù„',
        }),
      );
  }
}

Future<ProviderContainer> _pump(
  WidgetTester tester,
  _Scene scene, {
  required Locale locale,
  required double scale,
  Size size = const Size(360, 800),
}) async {
  tester.view.physicalSize = size * 2;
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

Future<void> _tab(WidgetTester tester, int index) async {
  await tester.tap(find.byKey(Key('shell.nav.$index')));
  await tester.pumpAndSettle();
}

void main() {
  setUpAll(() async {
    if (_dir.isEmpty) fail('Pass --dart-define=SHOTS_DIR=<folder>');
    await _loadFonts();
  });

  for (final size in const [Size(360, 800), Size(411, 891)]) {
    for (final (code, scale) in const [
      ('ar', 1.0),
      ('ar', 1.3),
      ('ar', 2.0),
      ('en', 1.0),
      ('en', 1.3),
      ('en', 2.0),
    ]) {
      final locale = Locale(code);
      final suffix =
          '${size.width.toInt()}_${code}_${scale.toString().replaceAll('.', '')}';
      Future<ProviderContainer> pump(WidgetTester tester, _Scene scene) =>
          _pump(tester, scene, locale: locale, scale: scale, size: size);

      testWidgets('home current $suffix', (tester) async {
        await pump(tester, _Scene(FakeBackend()));
        await _shot(tester, 'home_current_$suffix');
      });

      testWidgets('home next $suffix', (tester) async {
        await pump(
          tester,
          _Scene(
            FakeBackend(),
            sharing: false,
            tasks: [
              taskJson(4, recipientName: 'Ù…Ø­Ù…ÙˆØ¯ Ø¯ÙˆÙŠÙƒØ§Øª'),
              taskJson(6, amount: '35.00', recipientName: 'Ø±Ù†Ø§ Ø¹ÙˆØ¯Ø©'),
            ],
          ),
        );
        await _shot(tester, 'home_next_$suffix');
      });

      testWidgets('home empty $suffix', (tester) async {
        await pump(
          tester,
          _Scene(FakeBackend(), tasks: const [], custody: const []),
        );
        await _shot(tester, 'home_empty_$suffix');
      });

      testWidgets('home location sheet $suffix', (tester) async {
        await pump(tester, _Scene(FakeBackend()));
        await tester.tap(find.byKey(const Key('home.location')));
        await _shot(tester, 'home_location_sheet_$suffix');
      });

      testWidgets('tasks $suffix', (tester) async {
        await pump(tester, _Scene(FakeBackend()));
        await _tab(tester, 1);
        await _shot(tester, 'tasks_$suffix');
      });

      testWidgets('search keyboard $suffix', (tester) async {
        await pump(tester, _Scene(FakeBackend()));
        await _tab(tester, 1);
        await tester.tap(find.byKey(const Key('tasks.searchToggle')));
        await tester.pumpAndSettle();
        tester.view.viewInsets = FakeViewPadding(bottom: size.height * 2 * 0.38);
        await tester.enterText(find.byKey(const Key('tasks.search')), 'Nablus');
        await tester.pump(const Duration(milliseconds: 300));
        await _shot(tester, 'search_keyboard_$suffix');
      });

      for (final (name, id) in const [
        ('out_for_delivery_cod', 'p-0001'),
        ('assigned', 'p-0002'),
        ('failed', 'p-0003'),
        ('delivered', 'p-0009'),
      ]) {
        testWidgets('details $name $suffix', (tester) async {
          await pump(tester, _Scene(FakeBackend()));
          await _tab(tester, 1);
          unawaited(
            GoRouter.of(
              tester.element(find.byKey(const Key('tasks.searchToggle'))),
            ).push('/tasks/$id'),
          );
          await tester.pumpAndSettle();
          await _shot(tester, 'details_${name}_$suffix');
          await tester.fling(
            find
                .byWidgetPredicate(
                  (w) =>
                      w is Scrollable && w.axisDirection == AxisDirection.down,
                )
                .last,
            const Offset(0, -900),
            2000,
          );
          await _shot(tester, 'details_${name}_more_$suffix');
        });
      }

      testWidgets('receive $suffix', (tester) async {
        await pump(tester, _Scene(FakeBackend()));
        await tester.ensureVisible(find.byKey(const Key('custody.strip')));
        await tester.pumpAndSettle();
        await tester.tap(find.byKey(const Key('custody.strip')));
        await _shot(tester, 'receive_$suffix');
      });

      testWidgets('history $suffix', (tester) async {
        await pump(tester, _Scene(FakeBackend()));
        await _tab(tester, 2);
        await _shot(tester, 'history_$suffix');
        await tester.tap(find.byKey(const Key('history.range')));
        await _shot(tester, 'history_range_sheet_$suffix');
      });

      testWidgets('account $suffix', (tester) async {
        await pump(tester, _Scene(FakeBackend()));
        await _tab(tester, 3);
        await _shot(tester, 'account_$suffix');
      });

      testWidgets('account suspended $suffix', (tester) async {
        await pump(tester, _Scene(FakeBackend(), suspended: true));
        await _tab(tester, 3);
        await _shot(tester, 'account_suspended_$suffix');
      });

      testWidgets('offline tasks $suffix', (tester) async {
        final container = await pump(tester, _Scene(FakeBackend()));
        await _tab(tester, 1);
        container.read(connectivityProvider.notifier).unreachable();
        await _shot(tester, 'tasks_offline_$suffix');
      });
    }
  }
}
