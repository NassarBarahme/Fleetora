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
import 'package:fleetora_driver/features/proof/proof_devices.dart';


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

List<Map<String, Object?>> _pending() => [
  {
    'parcelId': 'p-0002',
    'trackingNumber': '5448604107',
    'status': 'ASSIGNED',
    'priority': 'URGENT',
    'recipientName':
        'عبد الرحمن محمد أبو الهيجاء الطويل جدًا للاختبار في البطاقة',
    'destinationLocality': 'نابلس',
    'destinationArea': 'رفيديا',
    'pieces': 1,
    'revision': 1,
  },
  {
    'parcelId': 'p-0004',
    'trackingNumber': 'FL-D614F96025324A348B740B9CF4B2DA4B',
    'status': 'ASSIGNED',
    'priority': 'NORMAL',
    'recipientName': 'محمود دويكات',
    'destinationLocality': 'جنين',
    'destinationArea': 'المركز',
    'pieces': 2,
    'revision': 1,
  },
  {
    'parcelId': 'p-0005',
    'trackingNumber': '1234567897',
    'status': 'FAILED_DELIVERY',
    'priority': 'NORMAL',
    'recipientName': 'تسنيم مرعي',
    'destinationLocality': 'طولكرم',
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
    this.history,
    this.config,
    this.custody,
    this.extra = const [],
  });
  final List<Override> extra;
  final FakeBackend backend;
  final bool suspended;
  final bool sharing;
  final List<Map<String, Object?>>? tasks;
  final List<Map<String, Object?>>? history;
  final Map<String, Object?>? config;
  final List<Map<String, Object?>>? custody;
  final held = <Object?>{};
  final harness = SharingHarness()..now = historyNow;

  List<Override> get sceneOverrides => [
    ...extra,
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

    testWidgets('receive $suffix', (tester) async {
      await _pump(tester, _Scene(FakeBackend()), locale: locale, scale: scale);
      await _shot(tester, 'tasks_strip_$suffix');
      await tester.tap(find.byKey(const Key('custody.strip')));
      await _shot(tester, 'receive_$suffix');
      await tester.enterText(
        find.byKey(const Key('custody.field')),
        '5448604108',
      );
      await _shot(tester, 'receive_invalid_$suffix');
      await tester.enterText(find.byKey(const Key('custody.field')), '7');
      await tester.enterText(find.byKey(const Key('custody.field')), '');
      await tester.tap(find.byKey(const Key('custody.selectAll')));
      await tester.pumpAndSettle();
      await _shot(tester, 'receive_selected_$suffix');
      await tester.tap(
        find.descendant(
          of: find.byType(ActionBar),
          matching: find.byType(FleetoraButton),
        ),
      );
      await tester.pumpAndSettle();
      await _shot(tester, 'receive_confirm_dialog_$suffix');
      await tester.tap(
        find
            .descendant(
              of: find.byType(AlertDialog),
              matching: find.byType(FleetoraButton),
            )
            .last,
      );
      await tester.pumpAndSettle();
      await tester.pump(const Duration(seconds: 5));
      await _shot(tester, 'receive_results_$suffix');
      await tester.fling(
        find
            .byWidgetPredicate(
              (w) => w is Scrollable && w.axisDirection == AxisDirection.down,
            )
            .last,
        const Offset(0, -4000),
        4000,
      );
      await _shot(tester, 'receive_results_end_$suffix');
    });

    testWidgets('custody notice details $suffix', (tester) async {
      final backend = FakeBackend();
      final scene = _Scene(
        backend,
        config: {
          ...appConfigJson(),
          'flags': {
            'codDeliveryEnabled': true,
            'requireCustodyBeforeStart': true,
          },
        },
        custody: [
          {..._pending().first, 'parcelId': 'p-0001'},
        ],
      );
      await _pump(tester, scene, locale: locale, scale: scale);
      backend.on(
        'GET /driver/parcels/p-0001',
        (_) => ok({
          ...parcelJson(1, status: 'ASSIGNED'),
          'trackingNumber': '5448604107',
          'recipientName': 'تسنيم مرعي',
          'amountToCollect': '0.00',
        }),
      );
      await tester.tap(find.byKey(const ValueKey('task.p-0001')));
      await _shot(tester, 'custody_notice_$suffix');
    });

    testWidgets('custody required dialog $suffix', (tester) async {
      final backend = FakeBackend();
      await _pump(tester, _Scene(backend), locale: locale, scale: scale);
      backend
        ..on(
          'GET /driver/parcels/p-0001',
          (_) => ok({
            ...parcelJson(1, status: 'ASSIGNED'),
            'trackingNumber': '5448604107',
            'recipientName': 'تسنيم مرعي',
            'amountToCollect': '0.00',
          }),
        )
        ..on(
          'POST /driver/parcels/p-0001/start-delivery',
          (_) => refuse(409, code: 'CUSTODY_REQUIRED'),
        );
      await tester.tap(find.byKey(const ValueKey('task.p-0001')));
      await tester.pumpAndSettle();
      await tester.tap(
        find.descendant(
          of: find.byType(ActionBar),
          matching: find.byType(FleetoraButton),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(
        find
            .descendant(
              of: find.byType(AlertDialog),
              matching: find.byType(FleetoraButton),
            )
            .last,
      );
      await tester.pumpAndSettle();
      await _shot(tester, 'custody_required_dialog_$suffix');
      await tester.tap(
        find
            .descendant(
              of: find.byType(AlertDialog),
              matching: find.byType(FleetoraButton),
            )
            .last,
      );
      await _shot(tester, 'receive_prefilled_$suffix');
    });

    Future<void> openProof(
      WidgetTester tester, {
      CameraAccess access = CameraAccess.granted,
      String amount = '480.00',
    }) async {
      final backend = FakeBackend();
      final detail = {
        ...parcelJson(
          1,
          status: 'OUT_FOR_DELIVERY',
          latitude: null,
          longitude: null,
        ),
        'trackingNumber': '5448604107',
        'recipientName': 'تسنيم مرعي',
        'amountToCollect': amount,
        'proofRequirement': 'PHOTO',
      };
      final scene = _Scene(
        backend,
        extra: _proofOverrides(access),
        tasks: [
          {
            ...taskJson(
              1,
              status: 'OUT_FOR_DELIVERY',
              amount: amount,
              recipientName: 'تسنيم مرعي',
            ),
            'trackingNumber': '5448604107',
            'proofRequirement': 'PHOTO',
          },
        ],
      );
      await _pump(tester, scene, locale: locale, scale: scale);
      backend.on('GET /driver/parcels/p-0001', (_) => ok(detail));
      await tester.tap(find.byKey(const ValueKey('task.p-0001')));
      await tester.pumpAndSettle();
      await tester.tap(
        find
            .descendant(
              of: find.byType(ActionBar),
              matching: find.byType(FleetoraButton),
            )
            .first,
      );
      await tester.pumpAndSettle();
    }

    testWidgets('proof $suffix', (tester) async {
      await openProof(tester);
      await _shot(tester, 'proof_empty_$suffix');
      await tester.enterText(find.byKey(const Key('proof.name')), 'S');
      await _shot(tester, 'proof_name_error_$suffix');
      await tester.enterText(
        find.byKey(const Key('proof.name')),
        ar ? 'سارة أحمد' : 'Sara Ahmad',
      );
      await tester.scrollUntilVisible(
        find.byKey(const Key('proof.camera')),
        200,
        scrollable: find
            .descendant(
              of: find.byKey(const Key('proof.list')),
              matching: find.byType(Scrollable),
            )
            .first,
      );
      await tester.ensureVisible(find.byKey(const Key('proof.camera')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('proof.camera')));
      await _shot(tester, 'camera_live_$suffix');
      await tester.tap(find.byKey(const Key('camera.capture')));
      await _shot(tester, 'camera_review_$suffix');
      await tester.tap(find.byKey(const Key('camera.use')));
      await _shot(tester, 'proof_with_photo_$suffix');
    });

    testWidgets('proof upload failed $suffix', (tester) async {
      await openProof(tester, amount: '0.00');
      await tester.enterText(
        find.byKey(const Key('proof.name')),
        ar ? 'سارة أحمد' : 'Sara Ahmad',
      );
      await tester.scrollUntilVisible(
        find.byKey(const Key('proof.camera')),
        200,
        scrollable: find
            .descendant(
              of: find.byKey(const Key('proof.list')),
              matching: find.byType(Scrollable),
            )
            .first,
      );
      await tester.ensureVisible(find.byKey(const Key('proof.camera')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('proof.camera')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('camera.capture')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('camera.use')));
      await tester.pumpAndSettle();
      await tester.tap(
        find
            .descendant(
              of: find.byType(ActionBar),
              matching: find.byType(FleetoraButton),
            )
            .first,
      );
      await tester.pumpAndSettle();
      await tester.fling(
        find
            .descendant(
              of: find.byKey(const Key('proof.list')),
              matching: find.byType(Scrollable),
            )
            .first,
        const Offset(0, -3000),
        3000,
      );
      await _shot(tester, 'proof_upload_failed_$suffix');
    });

    for (final (name, access) in const [
      ('rationale', CameraAccess.denied),
      ('blocked', CameraAccess.permanentlyDenied),
    ]) {
      testWidgets('camera $name $suffix', (tester) async {
        await openProof(tester, access: access);
        await tester.scrollUntilVisible(
          find.byKey(const Key('proof.camera')),
          200,
          scrollable: find
              .descendant(
                of: find.byKey(const Key('proof.list')),
                matching: find.byType(Scrollable),
              )
              .first,
        );
        await tester.ensureVisible(find.byKey(const Key('proof.camera')));
        await tester.pumpAndSettle();
        await tester.tap(find.byKey(const Key('proof.camera')));
        await _shot(tester, 'camera_${name}_$suffix');
      });
    }

    testWidgets('recorded proof $suffix', (tester) async {
      final backend = FakeBackend();
      await _pump(tester, _Scene(backend), locale: locale, scale: scale);
      backend.on(
        'GET /driver/parcels/p-0001',
        (_) => ok({
          ...parcelJson(
            1,
            status: 'DELIVERED',
            latitude: null,
            longitude: null,
          ),
          'trackingNumber': '5448604107',
          'recipientName': 'تسنيم مرعي',
          'amountToCollect': '0.00',
          'deliveryProof': {
            'recipientName': ar ? 'سارة أحمد' : 'Sara Ahmad',
            'recordedAt': '2026-12-11T09:12:00.000Z',
            'photo': true,
          },
        }),
      );
      await tester.tap(find.byKey(const ValueKey('task.p-0001')));
      await _shot(tester, 'recorded_proof_$suffix');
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

/// OD-237 screenshot fakes: a coloured stand-in for the camera, a real photo
/// (a soft gradient JPEG made once with sharp), no permission prompts.
class _ShotCamera implements ProofCamera {
  @override
  Future<void> initialize() async {}
  @override
  Widget preview() => const DecoratedBox(
    decoration: BoxDecoration(
      gradient: LinearGradient(colors: [Color(0xFF1E3A5F), Color(0xFF6B8CAE)]),
    ),
    child: Center(
      child: Icon(
        Icons.inventory_2_outlined,
        size: 96,
        color: FleetoraColors.surface,
      ),
    ),
  );
  @override
  bool get hasFlash => true;
  @override
  Future<void> setFlash(bool on) async {}
  @override
  Future<Uint8List> capture() async => _shotPhoto();
  @override
  Future<void> dispose() async {}
}

class _ShotPermission implements CameraPermissionService {
  _ShotPermission(this.access);
  CameraAccess access;
  @override
  Future<CameraAccess> status() async => access;
  @override
  Future<CameraAccess> request() async => access;
  @override
  Future<bool> openSettings() async => true;
}

class _ShotCompressor implements PhotoCompressor {
  @override
  Future<Uint8List> compress(Uint8List jpeg) async => Uint8List.fromList(jpeg);
}

Uint8List _shotPhoto() => Uint8List.fromList(
  File('${Directory.systemTemp.path}/fleetora_shot_photo.jpg')
      .readAsBytesSync(),
);

List<Override> _proofOverrides(CameraAccess access) => [
  proofCameraProvider.overrideWithValue(_ShotCamera.new),
  cameraPermissionProvider.overrideWithValue(_ShotPermission(access)),
  photoCompressorProvider.overrideWithValue(_ShotCompressor()),
];
