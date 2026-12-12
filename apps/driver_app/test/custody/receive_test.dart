import 'dart:async';
import 'dart:convert';

import 'package:fleetora_core/fleetora_core.dart' show ActionBar;
import 'package:fleetora_driver/features/custody/scan_source.dart';
import 'package:fleetora_driver/features/custody/tracking_input.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/misc.dart' show Override;
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';

import '../support/a11y_walk.dart';
import '../support/fakes.dart';
import '../support/ui.dart';
import '../support/history_fixtures.dart';
import '../support/task_fixtures.dart';
import '../tasks/task_actions_test.dart' show confirmDialog, dialogButton;

/// A valid OD-27 number (10 digits, Luhn) built from [n].
String luhnNumber(int n) {
  final prefix = (100000000 + n * 7919).toString();
  var sum = 0;
  final digits = '${prefix}0';
  for (var i = 0; i < digits.length; i++) {
    var d = digits.codeUnitAt(digits.length - 1 - i) - 0x30;
    if (i.isOdd) d *= 2;
    sum += d > 9 ? d - 9 : d;
  }
  return '$prefix${(10 - sum % 10) % 10}';
}

Map<String, Object?> pendingJson(
  int n, {
  String? tracking,
  int revision = 1,
  String priority = 'NORMAL',
}) => {
  'parcelId': 'p-${n.toString().padLeft(4, '0')}',
  'trackingNumber': tracking ?? luhnNumber(n),
  'status': 'ASSIGNED',
  'priority': priority,
  'recipientName': 'Recipient $n',
  'destinationLocality': 'Nablus',
  'destinationArea': 'Rafidia',
  'pieces': 1,
  'revision': revision,
};

void servePending(FakeBackend backend, List<Map<String, Object?>> items) =>
    backend.on(
      'GET /driver/custody/pending',
      (_) => ok({
        'items': items,
        'total': items.length,
        'page': 1,
        'pageSize': 100,
      }),
    );

/// Answers confirm-batch with [results] by tracking key (default CONFIRMED).
void serveConfirm(
  FakeBackend backend, {
  Map<String, String> results = const {},
}) => backend.on('POST /driver/custody/confirm-batch', (call) {
  final body = call.body! as Map<String, Object?>;
  final items = (body['items']! as List).cast<Map<String, Object?>>();
  return ok({
    'results': [
      for (final item in items)
        {
          'trackingNumber': item['trackingNumber'],
          'result':
              results[trackingKey(item['trackingNumber']! as String)] ??
              'CONFIRMED',
          'parcelId': null,
          'revision': null,
        },
    ],
    'confirmed': 0,
  });
});

List<Map<String, Object?>> batches(FakeBackend backend) => [
  for (final call in backend.calls)
    if (call.path == '/driver/custody/confirm-batch')
      jsonDecode(jsonEncode(call.body)) as Map<String, Object?>,
];

Future<void> pumpReceive(
  WidgetTester tester,
  FakeBackend backend, {
  List<Map<String, Object?>> pending = const [],
  Locale locale = const Locale('en'),
  Map<String, Object?>? config,
  List<Override> extra = const [],
  bool open = true,
  bool tall = true,
}) async {
  if (tall) {
    // A phone-like 400x1000 window, so the list fits above the action bar.
    tester.view.physicalSize = const Size(1200, 3000);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
  }
  serveDriver(backend, config: config);
  servePending(backend, pending);
  serveConfirm(backend);
  await pumpDriver(tester, backend, locale: locale, overrides: extra);
  if (open) {
    if (pending.isEmpty) {
      // No strip without waiting parcels: open the route itself.
      unawaited(
        GoRouter.of(tester.element(find.byType(Scaffold).first))
            .push('/tasks/receive'),
      );
    } else {
      await tester.tap(find.byKey(const Key('custody.strip')));
    }
    await tester.pumpAndSettle();
  }
}

/// Scrolls the Receive parcels list until [finder] is built and visible.
Future<void> reveal(WidgetTester tester, Finder finder) async {
  await tester.scrollUntilVisible(
    finder,
    200,
    scrollable: find
        .descendant(
          of: find.byKey(const Key('custody.list')),
          matching: find.byType(Scrollable),
        )
        .first,
  );
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
}

Future<void> typeNumber(WidgetTester tester, String text) async {
  await tester.enterText(find.byKey(const Key('custody.field')), text);
  await tester.pump();
}

String checkLine(WidgetTester tester) => tester
    .widgetList<Text>(
      find.descendant(
        of: find.byKey(const Key('custody.check')),
        matching: find.byType(Text),
      ),
    )
    .map((t) => t.data)
    .join();

Future<void> confirmReceipt(WidgetTester tester, int count) async {
  await tester.tap(find.text('Confirm receipt ($count)'));
  await tester.pumpAndSettle();
  await confirmDialog(tester, 'Confirm receipt');
}

class FakeScanner implements ScanSource {
  FakeScanner(this.value);
  final String? value;
  @override
  String get wire => 'SCAN';
  @override
  Future<String?> read(BuildContext context) async => value;
}

void main() {
  group('Receive tile on Home (OD-233, owner redesign task)', () {
    late FakeBackend backend;
    setUp(() => backend = FakeBackend());

    String spoken(WidgetTester tester) =>
        tester.getSemantics(find.byKey(const Key('custody.strip'))).label;

    testWidgets('shows the server count and opens Receive parcels', (
      tester,
    ) async {
      final semantics = tester.ensureSemantics();
      await pumpReceive(
        tester,
        backend,
        pending: [pendingJson(1), pendingJson(2), pendingJson(3)],
        open: false,
      );
      final tile = find.byKey(const Key('custody.strip'));
      expect(
        find.descendant(of: tile, matching: find.text('Receive parcels')),
        findsOneWidget,
      );
      expect(
        find.descendant(
          of: find.byKey(const Key('custody.strip.label')),
          matching: find.text('3'),
        ),
        findsOneWidget,
      );
      expect(spoken(tester), contains('3 parcels waiting for you to receive'));
      expect(tester.getSize(tile).height, greaterThanOrEqualTo(72));
      await tester.tap(tile);
      await tester.pumpAndSettle();
      expect(find.text('Receive parcels'), findsOneWidget);
      expect(find.byKey(const Key('custody.field')), findsOneWidget);
      semantics.dispose();
    });

    testWidgets('Arabic: one parcel and several parcels', (tester) async {
      final semantics = tester.ensureSemantics();
      await pumpReceive(
        tester,
        backend,
        pending: [pendingJson(1)],
        locale: const Locale('ar'),
        open: false,
      );
      expect(spoken(tester), contains('طرد واحد بانتظار استلامك'));
      servePending(backend, [pendingJson(1), pendingJson(2)]);
      await pullToRefresh(tester);
      await tester.pumpAndSettle();
      expect(spoken(tester), contains('2 طرود بانتظار استلامك'));
      semantics.dispose();
    });

    testWidgets(
      'silent when the list is empty or the read fails; never an error strip',
      (tester) async {
        await pumpReceive(tester, backend, open: false);
        expect(find.byKey(const Key('custody.strip')), findsNothing);
        for (final status in [503, 404, 403]) {
          backend.on('GET /driver/custody/pending', (_) => refuse(status));
          await pullToRefresh(tester);
          await tester.pumpAndSettle();
          expect(find.byKey(const Key('custody.strip')), findsNothing);
          expect(find.textContaining('Server message'), findsNothing);
        }
        // The tasks themselves are unaffected.
        expect(find.byKey(const Key('home.current')), findsOneWidget);
      },
    );

    testWidgets('hidden for a suspended driver (read-only, OD-118)', (
      tester,
    ) async {
      serveDriver(backend);
      backend.on('GET /driver/auth/me', (_) => ok(me(suspended: true)));
      servePending(backend, [pendingJson(1)]);
      await pumpDriver(tester, backend);
      expect(find.byKey(const Key('custody.strip')), findsNothing);
    });
  });

  group('Receive parcels: manual entry (OD-233)', () {
    late FakeBackend backend;
    setUp(() => backend = FakeBackend());

    testWidgets(
      'live length and Luhn checks with one line; Add only for a valid number',
      (tester) async {
        await pumpReceive(tester, backend, pending: [pendingJson(1)]);
        FleetoraAdd add() => FleetoraAdd(tester);
        await typeNumber(tester, '544860');
        expect(checkLine(tester), '6 of 10 digits');
        expect(add().enabled, isFalse);
        await typeNumber(tester, '5448604108');
        expect(
          checkLine(tester),
          'This tracking number is not valid. Check the digits.',
        );
        expect(add().enabled, isFalse);
        await typeNumber(tester, '5448604107');
        expect(checkLine(tester), 'The number is valid. Tap Add.');
        expect(add().enabled, isTrue);
        expect(
          tester
              .widget<TextField>(find.byKey(const Key('custody.field')))
              .controller!
              .text,
          '544 860 4107',
        );
      },
    );

    testWidgets(
      'spaces, dashes and pasted text are grouped 3-3-4; legacy FL- is accepted',
      (tester) async {
        await pumpReceive(tester, backend);
        await typeNumber(tester, '544-860-4107');
        expect(
          tester
              .widget<TextField>(find.byKey(const Key('custody.field')))
              .controller!
              .text,
          '544 860 4107',
        );
        await tester.tap(find.byKey(const Key('custody.keyboard')));
        await tester.pumpAndSettle();
        expect(
          tester
              .widget<TextField>(find.byKey(const Key('custody.field')))
              .keyboardType,
          TextInputType.visiblePassword,
        );
        await typeNumber(tester, 'fl-19f4');
        expect(
          tester
              .widget<TextField>(find.byKey(const Key('custody.field')))
              .controller!
              .text,
          'FL-19F4',
        );
        expect(checkLine(tester), 'The number is valid. Tap Add.');
        await typeNumber(tester, 'FL-');
        expect(checkLine(tester), 'Type the rest of the number.');
      },
    );

    testWidgets(
      'Add selects a listed parcel, adds an unlisted number by hand, and refuses a duplicate',
      (tester) async {
        await pumpReceive(
          tester,
          backend,
          pending: [pendingJson(1), pendingJson(2)],
        );
        expect(find.text('Confirm receipt (0)'), findsOneWidget);
        await typeNumber(tester, luhnNumber(2));
        await tester.tap(find.byKey(const Key('custody.add')));
        await tester.pumpAndSettle();
        expect(find.text('Confirm receipt (1)'), findsOneWidget);
        expect(
          tester
              .widget<TextField>(find.byKey(const Key('custody.field')))
              .controller!
              .text,
          isEmpty,
        );
        await typeNumber(tester, '5448604107');
        await tester.tap(find.byKey(const Key('custody.add')));
        await tester.pumpAndSettle();
        expect(find.text('Added by hand'), findsOneWidget);
        expect(find.text('Confirm receipt (2)'), findsOneWidget);
        for (final again in [luhnNumber(2), '544 860 4107']) {
          await typeNumber(tester, again);
          await tester.tap(find.byKey(const Key('custody.add')));
          await tester.pumpAndSettle();
          expect(
            checkLine(tester),
            'This number is already in the list.',
            reason: again,
          );
          expect(find.text('Confirm receipt (2)'), findsOneWidget);
        }
        // A number added by hand can be removed.
        await tester.tap(find.byKey(const Key('custody.remove.5448604107')));
        await tester.pumpAndSettle();
        expect(find.text('Added by hand'), findsNothing);
        expect(find.text('Confirm receipt (1)'), findsOneWidget);
      },
    );

    testWidgets(
      'select all and counts; nothing selected disables the action with its reason',
      (tester) async {
        await pumpReceive(
          tester,
          backend,
          pending: [pendingJson(1), pendingJson(2), pendingJson(3)],
        );
        expect(find.text('Selected: 0 of 3'), findsOneWidget);
        expect(find.text('Select at least one parcel.'), findsOneWidget);
        await tester.tap(find.byKey(const Key('custody.selectAll')));
        await tester.pumpAndSettle();
        expect(find.text('Selected: 3 of 3'), findsOneWidget);
        expect(find.text('Confirm receipt (3)'), findsOneWidget);
        final row = find.byKey(ValueKey('custody.row.${luhnNumber(2)}'));
        await reveal(tester, row);
        await tester.tap(row);
        await tester.pumpAndSettle();
        expect(find.text('Selected: 2 of 3'), findsOneWidget);
        await tester.tap(find.byKey(const Key('custody.selectAll')));
        await tester.pumpAndSettle();
        expect(find.text('Selected: 3 of 3'), findsOneWidget);
        await tester.tap(find.byKey(const Key('custody.selectAll')));
        await tester.pumpAndSettle();
        expect(find.text('Confirm receipt (0)'), findsOneWidget);
      },
    );
  });

  group('Receive parcels: confirmation results (DRIVER_API_V1 §10.4)', () {
    late FakeBackend backend;
    setUp(() => backend = FakeBackend());

    const codes = {
      'CONFIRMED': 'Receipt confirmed',
      'ALREADY_CONFIRMED': 'Already confirmed',
      'NOT_FOUND_OR_NOT_YOURS': 'Not found, or not your parcel',
      'INVALID_NUMBER': 'Not a valid tracking number',
      'NOT_READY': "Can't be received in its current status",
      'REVISION_CONFLICT': 'The parcel changed. Try again',
    };

    testWidgets(
      'every result is shown with icon and text; one request with revisions and source MANUAL',
      (tester) async {
        final pending = [
          for (var n = 1; n <= 6; n++) pendingJson(n, revision: n + 1),
        ];
        await pumpReceive(tester, backend, pending: pending);
        serveConfirm(
          backend,
          results: {
            for (final (i, code) in codes.keys.indexed) luhnNumber(i + 1): code,
          },
        );
        // Like the server afterwards: the held parcels are no longer pending.
        servePending(backend, pending.sublist(2));
        await tester.tap(find.byKey(const Key('custody.selectAll')));
        await tester.pumpAndSettle();
        await confirmReceipt(tester, 6);
        final sent = batches(backend).single;
        expect(sent['source'], 'MANUAL');
        expect(sent['items'], [
          for (var n = 1; n <= 6; n++)
            {'trackingNumber': luhnNumber(n), 'revision': n + 1},
        ]);
        expect(find.text('Confirmed: 1. Not confirmed: 4.'), findsOneWidget);
        for (final MapEntry(:key, :value) in codes.entries) {
          final result = find.byKey(Key('custody.result.$key'));
          await reveal(tester, result);
          expect(
            find.descendant(of: result, matching: find.text(value)),
            findsOneWidget,
            reason: key,
          );
          expect(
            find.descendant(of: result, matching: find.byType(Icon)),
            findsOneWidget,
            reason: key,
          );
        }
      },
    );

    testWidgets('failed items stay selected; a retry sends only them', (
      tester,
    ) async {
      await pumpReceive(
        tester,
        backend,
        pending: [pendingJson(1), pendingJson(2), pendingJson(3)],
      );
      serveConfirm(
        backend,
        results: {
          luhnNumber(2): 'REVISION_CONFLICT',
          luhnNumber(3): 'NOT_READY',
        },
      );
      servePending(backend, [pendingJson(2, revision: 2), pendingJson(3)]);
      await tester.tap(find.byKey(const Key('custody.selectAll')));
      await tester.pumpAndSettle();
      await confirmReceipt(tester, 3);
      expect(find.text('Confirm receipt (2)'), findsOneWidget);
      expect(find.text('Selected: 2 of 2'), findsOneWidget);
      serveConfirm(backend);
      servePending(backend, const []);
      // The success toast of the first confirmation has gone.
      await tester.pump(const Duration(seconds: 10));
      await tester.pumpAndSettle();
      await confirmReceipt(tester, 2);
      expect(
        [
          for (final item in batches(backend).last['items']! as List)
            (item as Map)['trackingNumber'],
        ],
        [luhnNumber(2), luhnNumber(3)],
      );
      // The retry uses the revision the refreshed list returned.
      expect((batches(backend).last['items']! as List).first, {
        'trackingNumber': luhnNumber(2),
        'revision': 2,
      });
      expect(find.text('Confirm receipt (0)'), findsOneWidget);
      expect(find.text('Confirmed: 2. Not confirmed: 0.'), findsOneWidget);
    });

    testWidgets(
      'a failed request keeps the selection and says nothing was saved',
      (tester) async {
        await pumpReceive(tester, backend, pending: [pendingJson(1)]);
        backend.on('POST /driver/custody/confirm-batch', (_) => refuse(503));
        await tester.tap(find.byKey(const Key('custody.selectAll')));
        await tester.pumpAndSettle();
        await confirmReceipt(tester, 1);
        expect(find.byKey(const Key('custody.requestError')), findsOneWidget);
        expect(find.textContaining('Nothing was saved.'), findsOneWidget);
        expect(find.text('Confirm receipt (1)'), findsOneWidget);
      },
    );

    testWidgets('a confirmation refreshes the strip and the Tasks list', (
      tester,
    ) async {
      await pumpReceive(tester, backend, pending: [pendingJson(1)]);
      await tester.tap(find.byKey(const Key('custody.selectAll')));
      await tester.pumpAndSettle();
      servePending(backend, const []);
      final reads = backend.paths.where((p) => p == 'GET /driver/tasks').length;
      await confirmReceipt(tester, 1);
      await tester.pageBack();
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('custody.strip')), findsNothing);
      expect(
        backend.paths.where((p) => p == 'GET /driver/tasks').length,
        greaterThan(reads),
      );
    });
  });

  group('camera scanner hook (DRIVER_BACKLOG 40)', () {
    testWidgets('no Scan button by default: no package, no permission', (
      tester,
    ) async {
      await pumpReceive(tester, FakeBackend(), pending: [pendingJson(1)]);
      expect(find.byKey(const Key('custody.scan')), findsNothing);
    });

    testWidgets('a plugged-in scanner adds what it reads and is sent as SCAN', (
      tester,
    ) async {
      final backend = FakeBackend();
      await pumpReceive(
        tester,
        backend,
        pending: [pendingJson(1)],
        extra: [
          cameraScanSourceProvider.overrideWithValue(FakeScanner('5448604107')),
        ],
      );
      await tester.tap(find.byKey(const Key('custody.scan')));
      await tester.pumpAndSettle();
      expect(find.text('Added by hand'), findsOneWidget);
      expect(find.text('Confirm receipt (1)'), findsOneWidget);
      await confirmReceipt(tester, 1);
      final sent = batches(backend).single;
      expect(sent['source'], 'SCAN');
      expect(sent['items'], [
        {'trackingNumber': '5448604107'},
      ]);
    });

    testWidgets(
      'a scanned value that fails the checks goes to the field, not the list',
      (tester) async {
        await pumpReceive(
          tester,
          FakeBackend(),
          pending: [pendingJson(1)],
          extra: [
            cameraScanSourceProvider.overrideWithValue(
              FakeScanner('5448604108'),
            ),
          ],
        );
        await tester.tap(find.byKey(const Key('custody.scan')));
        await tester.pumpAndSettle();
        expect(find.text('Confirm receipt (0)'), findsOneWidget);
        expect(
          checkLine(tester),
          'This tracking number is not valid. Check the digits.',
        );
      },
    );
  });

  group('text scale 2.0 at 360dp and TalkBack (OD-166)', () {
    for (final code in ['ar', 'en']) {
      testWidgets(
        '$code: Home with the tile and Receive parcels with results do not overflow',
        (tester) async {
          tester.view.physicalSize = const Size(720, 1600);
          tester.view.devicePixelRatio = 2;
          tester.platformDispatcher.textScaleFactorTestValue = 2.0;
          addTearDown(tester.view.reset);
          addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
          final backend = FakeBackend();
          await pumpReceive(
            tester,
            backend,
            locale: Locale(code),
            pending: [
              pendingJson(1, priority: 'URGENT'),
              pendingJson(2, tracking: 'FL-D614F96025324A348B740B9CF4B2DA4B'),
              pendingJson(3),
            ],
            open: false,
            tall: false,
          );
          expect(tester.takeException(), isNull);
          await tester.ensureVisible(find.byKey(const Key('custody.strip')));
          await tester.pumpAndSettle();
          await tester.tap(find.byKey(const Key('custody.strip')));
          await tester.pumpAndSettle();
          await typeNumber(tester, '5448604108');
          expect(tester.takeException(), isNull);
          serveConfirm(
            backend,
            results: {luhnNumber(2): 'NOT_FOUND_OR_NOT_YOURS'},
          );
          await reveal(tester, find.byKey(const Key('custody.selectAll')));
          await tester.tap(find.byKey(const Key('custody.selectAll')));
          await tester.pumpAndSettle();
          await tester.tap(
            find.descendant(
              of: find.byType(ActionBar),
              matching: find.textContaining('(3)'),
            ),
          );
          await tester.pumpAndSettle();
          final confirm = dialogButton(
            code == 'ar' ? 'تأكيد الاستلام' : 'Confirm receipt',
          );
          await tester.tap(confirm);
          await tester.pumpAndSettle();
          expect(tester.takeException(), isNull);
          await tester.fling(
            find.byKey(const Key('custody.list')),
            const Offset(0, -3000),
            3000,
          );
          await tester.pumpAndSettle();
          expect(tester.takeException(), isNull);
        },
      );
    }

    testWidgets(
      'the TalkBack walk passes on Home with the tile and on Receive parcels',
      (tester) async {
        final semantics = tester.ensureSemantics();
        final backend = FakeBackend();
        await pumpReceive(
          tester,
          backend,
          pending: [pendingJson(1), pendingJson(2)],
          open: false,
        );
        await expectAccessible(tester, 'home with the receive tile');
        await tester.tap(find.byKey(const Key('custody.strip')));
        await tester.pumpAndSettle();
        await expectAccessible(tester, 'receive parcels');
        await tester.tap(find.byKey(const Key('custody.selectAll')));
        await tester.pumpAndSettle();
        serveConfirm(backend, results: {luhnNumber(2): 'NOT_READY'});
        await confirmReceipt(tester, 2);
        await expectAccessible(tester, 'receive parcels with results');
        semantics.dispose();
      },
    );
  });

  group('start-delivery and CUSTODY_REQUIRED (OD-233)', () {
    late FakeBackend backend;
    setUp(() => backend = FakeBackend());

    Future<void> openAssigned(
      WidgetTester tester, {
      Map<String, Object?>? config,
      List<Map<String, Object?>> pending = const [],
      bool pendingFails = false,
    }) async {
      serveDriver(backend, config: config, tasks: [taskJson(7)]);
      if (pendingFails) {
        backend.on('GET /driver/custody/pending', (_) => refuse(503));
      } else {
        servePending(backend, pending);
      }
      // No pin: the map view needs a device.
      backend.on(
        'GET /driver/parcels/p-0007',
        (_) => ok({
          ...parcelJson(7, status: 'ASSIGNED', latitude: null, longitude: null),
          'amountToCollect': '0.00',
        }),
      );
      await pumpDriver(tester, backend);
      await openTasksTab(tester);
      await tester.tap(find.byKey(const ValueKey('task.p-0007')));
      await tester.pumpAndSettle();
    }

    Map<String, Object?> flag(bool? value) => {
      ...appConfigJson(),
      'flags': {
        'codDeliveryEnabled': true,
        'requireCustodyBeforeStart': ?value,
      },
    };

    testWidgets(
      '409 CUSTODY_REQUIRED shows the calm dialog; Receive parcel opens the screen prefilled',
      (tester) async {
        await openAssigned(tester);
        backend.on(
          'POST /driver/parcels/p-0007/start-delivery',
          (_) => refuse(409, code: 'CUSTODY_REQUIRED'),
        );
        await tester.tap(find.text('Start delivery'));
        await tester.pumpAndSettle();
        await confirmDialog(tester, 'Start delivery');
        expect(
          find.text('Confirm receipt of this parcel first'),
          findsOneWidget,
        );
        expect(
          find.textContaining('Confirm that you received the parcel'),
          findsOneWidget,
        );
        expect(find.textContaining('Server message'), findsNothing);
        await confirmDialog(tester, 'Receive parcel');
        expect(find.text('Receive parcels'), findsOneWidget);
        expect(
          tester
              .widget<TextField>(find.byKey(const Key('custody.field')))
              .controller!
              .text,
          '100 000 0007',
        );
      },
    );

    testWidgets(
      'Cancel in the dialog stays on the details with Start delivery',
      (tester) async {
        await openAssigned(tester);
        backend.on(
          'POST /driver/parcels/p-0007/start-delivery',
          (_) => refuse(409, code: 'CUSTODY_REQUIRED'),
        );
        await tester.tap(find.text('Start delivery'));
        await tester.pumpAndSettle();
        await confirmDialog(tester, 'Start delivery');
        await confirmDialog(tester, 'Cancel');
        expect(find.text('Receive parcels'), findsNothing);
        expect(find.text('Start delivery'), findsOneWidget);
      },
    );

    testWidgets(
      'flag on and the parcel waits: the notice replaces the error and Start is disabled',
      (tester) async {
        await openAssigned(
          tester,
          config: flag(true),
          pending: [pendingJson(7, tracking: '1000000007')],
        );
        expect(find.byKey(const Key('details.custodyNotice')), findsOneWidget);
        // The notice and the disabled action's reason say the same thing.
        expect(
          find.text('Confirm receipt of this parcel first'),
          findsNWidgets(2),
        );
        await tester.tap(find.text('Start delivery'));
        await tester.pumpAndSettle();
        expect(find.byType(AlertDialog), findsNothing);
        await tester.tap(find.byKey(const Key('details.receive')));
        await tester.pumpAndSettle();
        expect(
          tester
              .widget<TextField>(find.byKey(const Key('custody.field')))
              .controller!
              .text,
          '100 000 0007',
        );
      },
    );

    for (final (name, config, pending, fails) in [
      ('flag off', true, true, false),
      ('flag not sent (older server)', false, true, false),
      ('flag on but the parcel is confirmed', true, false, false),
      ('flag on but the pending read fails', true, true, true),
    ]) {
      testWidgets('$name: exactly as before', (tester) async {
        await openAssigned(
          tester,
          config: name == 'flag off'
              ? flag(false)
              : config
              ? flag(true)
              : flag(null),
          pending: pending
              ? [pendingJson(7, tracking: '1000000007')]
              : const [],
          pendingFails: fails,
        );
        expect(find.byKey(const Key('details.custodyNotice')), findsNothing);
        expect(find.text('Confirm receipt of this parcel first'), findsNothing);
        await tester.tap(find.text('Start delivery'));
        await tester.pumpAndSettle();
        expect(find.byType(AlertDialog), findsOneWidget);
      });
    }
  });
}

/// The Add button's enabled state.
class FleetoraAdd {
  FleetoraAdd(this.tester);
  final WidgetTester tester;
  bool get enabled {
    final buttons = tester.widgetList<ButtonStyleButton>(
      find.descendant(
        of: find.byKey(const Key('custody.add')),
        matching: find.byWidgetPredicate((w) => w is ButtonStyleButton),
      ),
    );
    return buttons.single.onPressed != null;
  }
}
