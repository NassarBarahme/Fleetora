import 'dart:convert';

import 'package:dio/dio.dart' show FormData;
import 'package:fleetora_core/fleetora_core.dart'
    show ActionBar, FleetoraButton;
import 'package:fleetora_driver/core/maps_launcher.dart';
import 'package:fleetora_driver/features/proof/proof_devices.dart';
import 'package:fleetora_driver/features/tasks/data/idempotency_key.dart';
import 'package:fleetora_driver/features/tasks/task_details_page.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/misc.dart' show Override;
import 'package:flutter_test/flutter_test.dart';

import '../support/a11y_walk.dart';
import '../support/fakes.dart';
import '../support/ui.dart';
import '../support/history_fixtures.dart';
import '../support/task_fixtures.dart';

/// A real 64x48 JPEG (decodable by the preview); a fresh copy each time.
final _jpeg = base64Decode(
  '/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAwAEADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAb/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCMAWaWAAAAAAAAAAAAAAAAAAAAAAf/2Q==',
);
Uint8List fakeJpeg() => Uint8List.fromList(_jpeg);

/// JPEG markers around [size] filler bytes (for the size limit only).
Uint8List bigJpeg(int size) => Uint8List.fromList([
  0xff,
  0xd8,
  0xff,
  0xe0,
  ...List.filled(size, 7),
  0xff,
  0xd9,
]);

class FakeCamera implements ProofCamera {
  FakeCamera({this.unavailable = false, this.flash = true});
  final bool unavailable;
  final bool flash;
  int disposed = 0;
  int captures = 0;
  final List<bool> flashCalls = [];
  @override
  Future<void> initialize() async {
    if (unavailable) throw const ProofCameraUnavailable();
  }

  @override
  Widget preview() =>
      Container(key: const Key('fake.preview'), color: const Color(0xFF334455));
  @override
  bool get hasFlash => flash;
  @override
  Future<void> setFlash(bool on) async => flashCalls.add(on);
  @override
  Future<Uint8List> capture() async {
    captures++;
    return fakeJpeg();
  }

  @override
  Future<void> dispose() async => disposed++;
}

class FakePermission implements CameraPermissionService {
  FakePermission(this.current, {this.afterRequest});
  CameraAccess current;
  final CameraAccess? afterRequest;
  int requests = 0, settings = 0;
  @override
  Future<CameraAccess> status() async => current;
  @override
  Future<CameraAccess> request() async {
    requests++;
    return current = afterRequest ?? current;
  }

  @override
  Future<bool> openSettings() async {
    settings++;
    return true;
  }
}

/// Keeps every photo it returns, to check that the app wipes it afterwards.
class FakeCompressor implements PhotoCompressor {
  final List<Uint8List> outputs = [];
  @override
  Future<Uint8List> compress(Uint8List jpeg) async {
    final out = fakeJpeg();
    outputs.add(out);
    return out;
  }
}

class Rig {
  Rig({
    CameraAccess access = CameraAccess.granted,
    CameraAccess? afterRequest,
    this.unavailable = false,
  }) : permission = FakePermission(access, afterRequest: afterRequest);
  final FakePermission permission;
  final bool unavailable;
  final compressor = FakeCompressor();
  final cameras = <FakeCamera>[];
  DateTime now = DateTime.utc(2026, 12, 11, 10);
  int keys = 0;

  List<Override> get overrides => [
    mapsLauncherProvider.overrideWithValue((_) async => true),
    proofCameraProvider.overrideWithValue(() {
      final camera = FakeCamera(unavailable: unavailable);
      cameras.add(camera);
      return camera;
    }),
    cameraPermissionProvider.overrideWithValue(permission),
    photoCompressorProvider.overrideWithValue(compressor),
    idempotencyKeyProvider.overrideWithValue(
      () => 'proof-key-${++keys}-0123456789abcdef',
    ),
    pinMapBuilderProvider.overrideWithValue(
      (pin, label) => const SizedBox(height: 120),
    ),
  ];
}

const _path = '/driver/parcels/p-0007';
Map<String, Object?> outDetail({
  String? requirement,
  String amount = '0.00',
  Map<String, Object?>? proof,
}) => {
  ...parcelJson(7, status: 'OUT_FOR_DELIVERY'),
  'amountToCollect': amount,
  'proofRequirement': ?requirement,
  'deliveryProof': ?proof,
};

Future<void> openParcel(
  WidgetTester tester,
  FakeBackend backend,
  Rig rig,
  Map<String, Object?> detail, {
  Locale locale = const Locale('en'),
}) async {
  serveDriver(
    backend,
    tasks: [
      {
        ...taskJson(7, status: 'OUT_FOR_DELIVERY'),
        if (detail['proofRequirement'] != null)
          'proofRequirement': detail['proofRequirement'],
      },
    ],
  );
  backend.on('GET $_path', (_) => ok(detail));
  await pumpDriver(
    tester,
    backend,
    locale: locale,
    overrides: rig.overrides,
    now: () => rig.now,
  );
  await openTasksTab(tester);
  // At 200% text the header can push the card below the fold.
  await tester.scrollUntilVisible(
    find.byKey(const ValueKey('task.p-0007')),
    200,
    scrollable: find
        .byWidgetPredicate(
          (w) => w is Scrollable && w.axisDirection == AxisDirection.down,
        )
        .first,
  );
  await tester.pumpAndSettle();
  await tester.tap(find.byKey(const ValueKey('task.p-0007')));
  await tester.pumpAndSettle();
}

Future<void> tapDeliver(
  WidgetTester tester, {
  String label = 'Confirm delivery',
}) async {
  await tester.tap(
    find
        .descendant(of: find.byType(ActionBar), matching: find.text(label))
        .first,
  );
  await tester.pumpAndSettle();
}

Future<void> typeName(WidgetTester tester, String name) async {
  await tester.enterText(find.byKey(const Key('proof.name')), name);
  await tester.pump();
}

Future<void> takePhoto(WidgetTester tester) async {
  await tester.tap(find.byKey(const Key('proof.camera')));
  await tester.pumpAndSettle();
  await tester.tap(find.byKey(const Key('camera.capture')));
  await tester.pumpAndSettle();
  await tester.tap(find.byKey(const Key('camera.use')));
  await tester.pumpAndSettle();
}

Future<void> proofPrimary(WidgetTester tester, String label) async {
  await tester.tap(
    find
        .descendant(of: find.byType(ActionBar), matching: find.text(label))
        .first,
  );
  await tester.pumpAndSettle();
}

Map<String, Object?> deliveredBody(FakeBackend backend) =>
    backend.calls
            .lastWhere(
              (c) => c.method == 'POST' && c.path == '$_path/delivered',
            )
            .body!
        as Map<String, Object?>;
List<Call> uploads(FakeBackend backend) => [
  for (final c in backend.calls)
    if (c.path == '$_path/proof') c,
];

void main() {
  late FakeBackend backend;
  setUp(() => backend = FakeBackend());

  group('requirement states (OD-237)', () {
    testWidgets(
      'none or unknown: Confirm delivery asks in the old dialog; no proof screen, no proof fields',
      (tester) async {
        final rig = Rig();
        await openParcel(tester, backend, rig, outDetail());
        backend.on('POST $_path/delivered', (_) => ok(outDetail()));
        await tapDeliver(tester);
        expect(find.text('Proof of delivery'), findsNothing);
        expect(find.byType(AlertDialog), findsOneWidget);
        await tester.tap(
          find.descendant(
            of: find.byType(AlertDialog),
            matching: find.widgetWithText(FleetoraButton, 'Confirm delivery'),
          ),
        );
        await tester.pumpAndSettle();
        expect(deliveredBody(backend).keys, isNot(contains('recipientName')));
        expect(deliveredBody(backend).keys, isNot(contains('proofId')));
      },
    );

    testWidgets(
      'RECIPIENT_NAME: the name only; validation under the field; the delivery carries the trimmed name',
      (tester) async {
        final rig = Rig();
        await openParcel(
          tester,
          backend,
          rig,
          outDetail(requirement: 'RECIPIENT_NAME'),
        );
        await tapDeliver(tester);
        expect(find.text('Proof of delivery'), findsOneWidget);
        expect(find.text('Delivery photo'), findsNothing);
        expect(find.text('Enter the recipient\'s name first.'), findsOneWidget);
        await typeName(tester, 'S');
        expect(
          find.text('The name is too short: at least 2 letters.'),
          findsOneWidget,
        );
        await typeName(tester, 'Sara 2');
        expect(find.text('Use letters only for the name.'), findsOneWidget);
        await typeName(tester, '  سارة أحمد  ');
        final delivered = {
          ...outDetail(
            proof: {
              'recipientName': 'سارة أحمد',
              'recordedAt': '2026-12-11T10:00:00Z',
              'photo': false,
            },
          ),
          'status': 'DELIVERED',
        };
        backend
          ..on('POST $_path/delivered', (_) => ok(delivered))
          // The reload after the write returns the delivered parcel with its proof.
          ..on('GET $_path', (_) => ok(delivered));
        await proofPrimary(tester, 'Confirm delivery');
        expect(deliveredBody(backend)['recipientName'], 'سارة أحمد');
        expect(deliveredBody(backend).keys, isNot(contains('proofId')));
        expect(uploads(backend), isEmpty);
        // The recorded proof shows on the details, without any photo.
        expect(find.byKey(const Key('details.recordedProof')), findsOneWidget);
        expect(find.text('Delivery documented'), findsOneWidget);
        expect(find.textContaining('سارة أحمد'), findsWidgets);
        expect(find.byType(Image), findsNothing);
      },
    );

    testWidgets(
      'PHOTO: name and photo; capture, preview, retake, use; upload then delivered with the proofId',
      (tester) async {
        final rig = Rig();
        await openParcel(tester, backend, rig, outDetail(requirement: 'PHOTO'));
        await tapDeliver(tester);
        expect(find.text('Delivery photo'), findsWidgets);
        await typeName(tester, 'Sara');
        expect(find.text('Take the delivery photo first.'), findsOneWidget);
        await tester.tap(find.byKey(const Key('proof.camera')));
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('fake.preview')), findsOneWidget);
        await tester.tap(find.byKey(const Key('camera.flash')));
        await tester.pumpAndSettle();
        expect(rig.cameras.single.flashCalls, [true]);
        await tester.tap(find.byKey(const Key('camera.capture')));
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('camera.review')), findsOneWidget);
        final first = rig.compressor.outputs.single;
        await tester.tap(find.byKey(const Key('camera.retake')));
        await tester.pumpAndSettle();
        // Retake wipes the discarded photo.
        expect(first.every((b) => b == 0), isTrue);
        await tester.tap(find.byKey(const Key('camera.capture')));
        await tester.pumpAndSettle();
        await tester.tap(find.byKey(const Key('camera.use')));
        await tester.pumpAndSettle();
        expect(rig.cameras.single.disposed, 1);
        expect(find.byKey(const Key('proof.preview')), findsOneWidget);
        backend
          ..on('POST $_path/proof', (_) => ok({'proofId': 'proof-123'}))
          ..on('POST $_path/delivered', (_) => ok(outDetail()));
        await proofPrimary(tester, 'Confirm delivery');
        final upload = uploads(backend).single;
        expect(
          upload.options!.headers['Idempotency-Key'],
          'proof-key-1-0123456789abcdef',
        );
        expect(upload.body, isA<FormData>());
        final file = (upload.body! as FormData).files.single;
        expect(file.key, 'photo');
        expect(file.value.filename, 'proof.jpg');
        expect(file.value.contentType.toString(), 'image/jpeg');
        expect(deliveredBody(backend), containsPair('recipientName', 'Sara'));
        expect(deliveredBody(backend), containsPair('proofId', 'proof-123'));
        // After the upload the screen is gone and its photo is wiped.
        expect(rig.compressor.outputs.last.every((b) => b == 0), isTrue);
      },
    );
  });

  group('upload failure and retry', () {
    testWidgets(
      'a failed upload keeps the photo, shows retry, and retries with the same Idempotency-Key; delivered waits',
      (tester) async {
        final rig = Rig();
        await openParcel(tester, backend, rig, outDetail(requirement: 'PHOTO'));
        await tapDeliver(tester);
        await typeName(tester, 'Sara');
        await takePhoto(tester);
        backend.on('POST $_path/proof', (_) => refuse(503));
        await proofPrimary(tester, 'Confirm delivery');
        expect(find.byKey(const Key('proof.uploadError')), findsOneWidget);
        expect(find.byKey(const Key('proof.preview')), findsOneWidget);
        expect(backend.paths, isNot(contains('POST $_path/delivered')));
        // The client never retries a POST by itself (OD-161): exactly one call so far.
        expect(uploads(backend), hasLength(1));
        backend
          ..on('POST $_path/proof', (_) => ok({'proofId': 'proof-9'}))
          ..on('POST $_path/delivered', (_) => ok(outDetail()));
        await tester.ensureVisible(find.byKey(const Key('proof.retry')));
        await tester.pumpAndSettle();
        await tester.tap(find.byKey(const Key('proof.retry')));
        await tester.pumpAndSettle();
        expect(uploads(backend), hasLength(2));
        expect(
          uploads(backend)
              .map((c) => c.options!.headers['Idempotency-Key'])
              .toSet(),
          {'proof-key-1-0123456789abcdef'},
        );
        expect(deliveredBody(backend)['proofId'], 'proof-9');
      },
    );

    testWidgets('a refused proof on delivered says so and starts over', (
      tester,
    ) async {
      final rig = Rig();
      await openParcel(
        tester,
        backend,
        rig,
        outDetail(requirement: 'RECIPIENT_NAME'),
      );
      await tapDeliver(tester);
      await typeName(tester, 'Sara');
      backend.on(
        'POST $_path/delivered',
        (_) => refuse(409, code: 'PROOF_INVALID'),
      );
      await proofPrimary(tester, 'Confirm delivery');
      expect(
        find.textContaining('The proof of delivery was not accepted.'),
        findsOneWidget,
      );
    });
  });

  group('COD after proof (OD-160 unchanged)', () {
    testWidgets(
      'proof first, then the COD dialog; the delivery carries the collection and the proof',
      (tester) async {
        final rig = Rig();
        await openParcel(
          tester,
          backend,
          rig,
          outDetail(requirement: 'PHOTO', amount: '480.00'),
        );
        await tapDeliver(tester);
        await typeName(tester, 'Sara');
        await takePhoto(tester);
        backend
          ..on('POST $_path/proof', (_) => ok({'proofId': 'proof-cod'}))
          ..on('POST $_path/delivered', (_) => ok(outDetail(amount: '480.00')));
        await proofPrimary(tester, 'Continue');
        expect(find.byType(AlertDialog), findsOneWidget);
        expect(backend.paths, isNot(contains('POST $_path/delivered')));
        await tester.tap(
          find.descendant(
            of: find.byType(AlertDialog),
            matching: find.widgetWithText(FleetoraButton, 'Confirm delivery'),
          ),
        );
        await tester.pumpAndSettle();
        final body = deliveredBody(backend);
        expect(body, containsPair('amount', '480.00'));
        expect(body, containsPair('currency', 'ILS'));
        expect(body['idempotencyKey'], isA<String>());
        expect(body, containsPair('recipientName', 'Sara'));
        expect(body, containsPair('proofId', 'proof-cod'));
      },
    );
  });

  group('camera permission and devices', () {
    testWidgets(
      'rationale before the system prompt; denied then Open settings; never a crash',
      (tester) async {
        final rig = Rig(
          access: CameraAccess.denied,
          afterRequest: CameraAccess.denied,
        );
        await openParcel(tester, backend, rig, outDetail(requirement: 'PHOTO'));
        await tapDeliver(tester);
        await tester.tap(find.byKey(const Key('proof.camera')));
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('camera.rationale')), findsOneWidget);
        expect(rig.permission.requests, 0);
        await tester.tap(find.text('Continue'));
        await tester.pumpAndSettle();
        expect(rig.permission.requests, 1);
        expect(find.byKey(const Key('camera.denied')), findsOneWidget);
        await tester.tap(find.text('Open settings'));
        await tester.pumpAndSettle();
        expect(rig.permission.settings, 1);
        expect(rig.cameras, isEmpty);
      },
    );

    testWidgets('permanently denied: the blocked state with Open settings', (
      tester,
    ) async {
      final rig = Rig(access: CameraAccess.permanentlyDenied);
      await openParcel(tester, backend, rig, outDetail(requirement: 'PHOTO'));
      await tapDeliver(tester);
      await tester.tap(find.byKey(const Key('proof.camera')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('camera.blocked')), findsOneWidget);
      await tester.tap(find.text('Open settings'));
      expect(rig.permission.settings, 1);
    });

    testWidgets('no camera: a calm state and Back, no crash', (tester) async {
      final rig = Rig(unavailable: true);
      await openParcel(tester, backend, rig, outDetail(requirement: 'PHOTO'));
      await tapDeliver(tester);
      await tester.tap(find.byKey(const Key('proof.camera')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('camera.unavailable')), findsOneWidget);
      expect(tester.takeException(), isNull);
      expect(rig.cameras.single.disposed, 1);
      await tester.tap(find.text('Back'));
      await tester.pumpAndSettle();
      expect(find.text('Proof of delivery'), findsOneWidget);
    });

    test('compression limits: only a JPEG under 1.5 MB passes; the channel asks for 1280 px at quality 80', () async {
      expect(checkedJpeg(fakeJpeg()), isNotNull);
      expect(
        () => checkedJpeg(bigJpeg(proofMaxBytes)),
        throwsA(isA<PhotoTooLarge>()),
      );
      expect(
        () => checkedJpeg(Uint8List.fromList([0x89, 0x50, 0x4e, 0x47])),
        throwsFormatException,
      );
      expect(() => checkedJpeg(null), throwsFormatException);
      TestWidgetsFlutterBinding.ensureInitialized();
      const channel = MethodChannel('test/photo');
      Map<Object?, Object?>? seen;
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, (call) async {
            seen = call.arguments as Map<Object?, Object?>;
            return fakeJpeg();
          });
      final out = await const ChannelPhotoCompressor(channel)
          .compress(bigJpeg(4096));
      expect(out.length, fakeJpeg().length);
      expect(seen?['maxSide'], 1280);
      expect(seen?['quality'], 80);
      expect(proofMaxSide, 1280);
      expect(proofQuality, 80);
    });
  });

  group('privacy and cleanup', () {
    testWidgets(
      'back from the proof screen wipes the photo; cancel on the camera releases it',
      (tester) async {
        final rig = Rig();
        await openParcel(tester, backend, rig, outDetail(requirement: 'PHOTO'));
        await tapDeliver(tester);
        await tester.tap(find.byKey(const Key('proof.camera')));
        await tester.pumpAndSettle();
        await tester.tap(find.byKey(const Key('camera.cancel')));
        await tester.pumpAndSettle();
        expect(rig.cameras.single.disposed, 1);
        expect(find.byKey(const Key('proof.preview')), findsNothing);
        await takePhoto(tester);
        final photo = rig.compressor.outputs.last;
        await tester.pageBack();
        await tester.pumpAndSettle();
        expect(photo.every((b) => b == 0), isTrue);
        expect(
          backend.paths.where(
            (p) => p.endsWith('/proof') || p.endsWith('/delivered'),
          ),
          isEmpty,
        );
      },
    );

    testWidgets(
      'a photo left more than 60 s in the background is removed and must be taken again',
      (tester) async {
        final rig = Rig();
        await openParcel(tester, backend, rig, outDetail(requirement: 'PHOTO'));
        await tapDeliver(tester);
        await typeName(tester, 'Sara');
        await takePhoto(tester);
        final photo = rig.compressor.outputs.last;
        tester.binding.handleAppLifecycleStateChanged(
          AppLifecycleState.inactive,
        );
        tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
        tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
        rig.now = rig.now.add(const Duration(seconds: 61));
        tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
        tester.binding.handleAppLifecycleStateChanged(
          AppLifecycleState.inactive,
        );
        tester.binding.handleAppLifecycleStateChanged(
          AppLifecycleState.resumed,
        );
        await tester.pumpAndSettle();
        expect(photo.every((b) => b == 0), isTrue);
        expect(find.byKey(const Key('proof.preview')), findsNothing);
        expect(
          find.textContaining('The photo was removed to protect it'),
          findsOneWidget,
        );
      },
    );
  });

  group('text scale 2.0 at 360dp and TalkBack', () {
    for (final code in ['ar', 'en']) {
      testWidgets(
        '$code: the proof screen and the camera states do not overflow',
        (tester) async {
          tester.view.physicalSize = const Size(720, 1600);
          tester.view.devicePixelRatio = 2;
          tester.platformDispatcher.textScaleFactorTestValue = 2.0;
          addTearDown(tester.view.reset);
          addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
          final rig = Rig(
            access: CameraAccess.denied,
            afterRequest: CameraAccess.granted,
          );
          await openParcel(
            tester,
            backend,
            rig,
            outDetail(requirement: 'PHOTO', amount: '480.00'),
            locale: Locale(code),
          );
          await tester.tap(
            find
                .descendant(
                  of: find.byType(ActionBar),
                  matching: find.byType(FleetoraButton),
                )
                .first,
          );
          await tester.pumpAndSettle();
          expect(tester.takeException(), isNull);
          await tester.enterText(find.byKey(const Key('proof.name')), 'S');
          await tester.pump();
          expect(tester.takeException(), isNull);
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
          await tester.pumpAndSettle();
          await tester.tap(find.byKey(const Key('proof.camera')));
          await tester.pumpAndSettle();
          expect(find.byKey(const Key('camera.rationale')), findsOneWidget);
          expect(tester.takeException(), isNull);
        },
      );
    }

    testWidgets(
      'the TalkBack walk passes on the proof screen and the camera states',
      (tester) async {
        final semantics = tester.ensureSemantics();
        final rig = Rig(
          access: CameraAccess.denied,
          afterRequest: CameraAccess.granted,
        );
        await openParcel(tester, backend, rig, outDetail(requirement: 'PHOTO'));
        await tapDeliver(tester);
        await expectAccessible(tester, 'proof screen');
        await tester.tap(find.byKey(const Key('proof.camera')));
        await tester.pumpAndSettle();
        await expectAccessible(tester, 'camera rationale');
        await tester.tap(find.text('Continue'));
        await tester.pumpAndSettle();
        await expectAccessible(tester, 'camera live');
        await tester.tap(find.byKey(const Key('camera.capture')));
        await tester.pumpAndSettle();
        await expectAccessible(tester, 'camera review');
        await tester.tap(find.byKey(const Key('camera.use')));
        await tester.pumpAndSettle();
        await expectAccessible(tester, 'proof screen with photo');
        semantics.dispose();
      },
    );
  });
}
