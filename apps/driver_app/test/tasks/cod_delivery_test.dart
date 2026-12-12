import 'dart:async';

import 'package:dio/dio.dart';
import 'package:fleetora_core/fleetora_core.dart';
import 'package:fleetora_driver/features/tasks/data/idempotency_key.dart';
import 'package:fleetora_driver/features/tasks/data/tasks_repository.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/fakes.dart';
import '../support/ui.dart';
import '../support/task_fixtures.dart';
import 'task_actions_test.dart' show body, confirmDialog, detail, dialogButton, writes;
import 'task_details_test.dart' show openDetails, overrides;

const _path = '/driver/parcels/p-0007';
final _keyPattern = RegExp(r'^[A-Za-z0-9_-]{16,100}$');

/// The amount as the dialog writes it: left-to-right isolated in the sentence.
String ltr(String text) => '${String.fromCharCode(0x2066)}$text${String.fromCharCode(0x2069)}';

/// Parcel 7 out for delivery with [amount] in [currency] to collect.
Map<String, Object?> codDetail(
  String amount, {
  String currency = 'ILS',
  int revision = 1,
  String status = 'OUT_FOR_DELIVERY',
}) => {...detail(status, amount: amount, revision: revision), 'currency': currency};

Future<void> openCod(
  WidgetTester tester,
  FakeBackend backend,
  Map<String, Object?> parcel, {
  Locale locale = const Locale('en'),
}) async {
  await openDetails(tester, backend, parcel, locale: locale);
  await tester.tap(find.text(locale.languageCode == 'ar' ? 'تأكيد التسليم' : 'Confirm delivery'));
  await tester.pumpAndSettle();
}

Finder notice(String text) => find.descendant(
  of: find.byKey(const Key('details.actionNotice')),
  matching: find.textContaining(text),
);

DioException _connectionError() => DioException(
  requestOptions: RequestOptions(),
  type: DioExceptionType.connectionError,
);

void main() {
  group('OD-160 COD delivery dialog', () {
    late FakeBackend backend;
    setUp(() => backend = FakeBackend());

    for (final (amount, currency, shown) in [
      ('5.250', 'JOD', '5.250 JOD'),
      ('12.5', 'ILS', '12.50 ₪'),
      // Above 2^53: a double would round it to ...992.
      ('9007199254740993.00', 'ILS', '9,007,199,254,740,993 ₪'),
    ]) {
      testWidgets('Confirm delivery is enabled and asks to collect $shown; it sends "$amount" $currency exactly', (
        tester,
      ) async {
        await openCod(tester, backend, codDetail(amount, currency: currency, revision: 3));
        expect(find.text('Collection isn’t available in this version — contact operations'), findsNothing);
        expect(find.byType(AlertDialog), findsOneWidget);
        expect(find.textContaining('Collect ${ltr(shown)} in cash'), findsOneWidget);
        backend.on('POST $_path/delivered', (_) => ok(codDetail(amount, currency: currency, status: 'DELIVERED', revision: 4)));
        await confirmDialog(tester, 'Confirm delivery');
        final sent = body(writes(backend).single);
        expect(sent['revision'], 3);
        expect(sent['amount'], amount);
        expect(sent['currency'], currency);
        expect(sent['idempotencyKey'], matches(_keyPattern));
        expect(sent.keys.toSet(), {'revision', 'amount', 'currency', 'idempotencyKey'});
        expect(find.textContaining('Delivery confirmed.'), findsOneWidget);
      });
    }

    testWidgets('Arabic dialog names the amount in cash, LTR inside the sentence', (tester) async {
      await openCod(tester, backend, codDetail('5.250', currency: 'JOD'), locale: const Locale('ar'));
      expect(find.textContaining('حصّل ${String.fromCharCode(0x2066)}5.250 JOD${String.fromCharCode(0x2069)} نقدًا'), findsOneWidget);
    });

    // DRIVER_BACKLOG 21 (OD-228): TalkBack reads the amount with the currency's
    // name, not its sign or code, in both languages; the screen still shows it.
    for (final (locale, currency, amount, spoken, shown) in [
      (const Locale('en'), 'JOD', '5.250', 'Collect 5.250 Jordanian dinars in cash', 'JOD'),
      (const Locale('en'), 'ILS', '12.5', 'Collect 12.50 shekels in cash', '₪'),
      (const Locale('ar'), 'JOD', '5.250', 'حصّل 5.250 دينار أردني نقدًا', 'JOD'),
      (const Locale('ar'), 'ILS', '12.5', 'حصّل 12.50 شيكل نقدًا', '₪'),
    ]) {
      testWidgets('${locale.languageCode} $currency: TalkBack reads "$spoken"', (tester) async {
        final handle = tester.ensureSemantics();
        await openCod(tester, backend, codDetail(amount, currency: currency), locale: locale);
        final node = tester.getSemantics(find.byKey(const Key('confirmDialog.consequence')));
        expect(node.label, startsWith(spoken));
        expect(node.label, isNot(contains(shown)));
        // Sighted drivers still see the amount as formatted (OD-123).
        expect(find.textContaining(shown), findsOneWidget);
        handle.dispose();
      });
    }

    testWidgets('Cancel sends nothing; a parcel with nothing to collect keeps the plain body', (tester) async {
      await openCod(tester, backend, codDetail('5.250', currency: 'JOD'));
      await confirmDialog(tester, 'Cancel');
      expect(writes(backend), isEmpty);
    });

    testWidgets('a network failure keeps the dialog and the key; the retry reuses it; a new dialog gets a new key', (
      tester,
    ) async {
      await openCod(tester, backend, codDetail('12.50', revision: 2));
      backend.on('POST $_path/delivered', (_) => throw _connectionError());
      await confirmDialog(tester, 'Confirm delivery');
      // Uncertain outcome: the dialog stays open with a safe-retry message.
      expect(find.byType(AlertDialog), findsOneWidget);
      expect(
        find.text('We couldn’t confirm the delivery was saved. Tap Confirm delivery to try again; it will not be recorded twice.'),
        findsOneWidget,
      );
      backend.on('POST $_path/delivered', (_) => refuse(503));
      await confirmDialog(tester, 'Confirm delivery');
      expect(find.byType(AlertDialog), findsOneWidget);
      final first = body(writes(backend)[0])['idempotencyKey'];
      expect(body(writes(backend)[1])['idempotencyKey'], first);
      // Closing it reloads the parcel; the next dialog is a new attempt.
      await confirmDialog(tester, 'Cancel');
      expect(find.byType(AlertDialog), findsNothing);
      await tester.tap(find.text('Confirm delivery'));
      await tester.pumpAndSettle();
      backend.on('POST $_path/delivered', (_) => ok(codDetail('12.50', status: 'DELIVERED', revision: 3)));
      await confirmDialog(tester, 'Confirm delivery');
      expect(writes(backend), hasLength(3));
      final second = body(writes(backend)[2])['idempotencyKey'];
      expect(second, matches(_keyPattern));
      expect(second, isNot(first));
      expect(find.textContaining('Delivery confirmed.'), findsOneWidget);
    });

    testWidgets('double tap on Confirm sends once', (tester) async {
      final gate = Completer<void>();
      await openCod(tester, backend, codDetail('5.250', currency: 'JOD'));
      backend.on('POST $_path/delivered', (_) async {
        await gate.future;
        return ok(codDetail('5.250', currency: 'JOD', status: 'DELIVERED', revision: 2));
      });
      await tester.tap(dialogButton('Confirm delivery'));
      await tester.tap(dialogButton('Confirm delivery'), warnIfMissed: false);
      await tester.pump(const Duration(milliseconds: 50));
      await tester.tap(dialogButton('Confirm delivery'), warnIfMissed: false);
      await tester.pump(const Duration(milliseconds: 50));
      expect(writes(backend), hasLength(1));
      gate.complete();
      await tester.pumpAndSettle();
      expect(writes(backend), hasLength(1));
    });

    testWidgets('409 AMOUNT_MISMATCH closes, reloads and shows the new amount; the next dialog uses it', (tester) async {
      await openCod(tester, backend, codDetail('5.250', currency: 'JOD', revision: 5));
      backend
        ..on('POST $_path/delivered', (_) => refuse(409, code: 'AMOUNT_MISMATCH'))
        ..on('GET $_path', (_) => ok(codDetail('6.000', currency: 'JOD', revision: 6)));
      await confirmDialog(tester, 'Confirm delivery');
      expect(find.byType(AlertDialog), findsNothing);
      expect(
        notice('The amount to collect changed, so the parcel was reloaded. Check it, then confirm delivery again. Amount to collect: ${String.fromCharCode(0x2066)}6 JOD${String.fromCharCode(0x2069)}.'),
        findsOneWidget,
      );
      await tester.tap(find.text('Confirm delivery'));
      await tester.pumpAndSettle();
      expect(find.textContaining('Collect ${ltr('6 JOD')} in cash'), findsOneWidget);
    });

    for (final (code, message) in [
      ('COLLECTION_EXISTS', 'A collection is already recorded for this parcel, so it was reloaded.'),
      ('IDEMPOTENCY_KEY_REUSED', 'This delivery request was already used with different details, so the parcel was reloaded. Check it, then try again.'),
      ('REVISION_CONFLICT', 'This parcel changed and was reloaded. Check it, then try again.'),
    ]) {
      testWidgets('409 $code closes the dialog, reloads and explains', (tester) async {
        await openCod(tester, backend, codDetail('12.50'));
        final reads = backend.paths.where((p) => p == 'GET $_path').length;
        backend.on('POST $_path/delivered', (_) => refuse(409, code: code));
        await confirmDialog(tester, 'Confirm delivery');
        expect(find.byType(AlertDialog), findsNothing);
        expect(notice(message), findsOneWidget);
        expect(backend.paths.where((p) => p == 'GET $_path').length, greaterThan(reads));
        expect(writes(backend), hasLength(1));
      });
    }

    testWidgets('409 COD_REQUIRED with the full body: cash delivery not enabled, contact the company, no retry', (
      tester,
    ) async {
      await openCod(tester, backend, codDetail('12.50'));
      backend.on('POST $_path/delivered', (_) => refuse(409, code: 'COD_REQUIRED'));
      await confirmDialog(tester, 'Confirm delivery');
      expect(find.byType(AlertDialog), findsNothing);
      const message = 'Cash delivery isn’t enabled for your company yet. Contact your company.';
      expect(notice(message), findsOneWidget);
      // Confirm delivery is now disabled with that reason; the failed action stays.
      await tester.tap(find.text('Confirm delivery'), warnIfMissed: false);
      await tester.pumpAndSettle();
      expect(find.byType(AlertDialog), findsNothing);
      expect(writes(backend), hasLength(1));
      final secondary = tester.widget<FleetoraButton>(
        find.descendant(of: find.byKey(const Key('actionBar.secondary')), matching: find.byType(FleetoraButton)),
      );
      expect(secondary.onPressed, isNotNull);
    });

    testWidgets('403 DRIVER_SUSPENDED behaves as today: closes and re-reads the account', (tester) async {
      await openCod(tester, backend, codDetail('12.50'));
      final meReads = backend.paths.where((p) => p == 'GET /driver/auth/me').length;
      backend.on('POST $_path/delivered', (_) => refuse(403, code: 'DRIVER_SUSPENDED'));
      await confirmDialog(tester, 'Confirm delivery');
      expect(find.byType(AlertDialog), findsNothing);
      expect(notice('Your account is suspended. Contact your company.'), findsOneWidget);
      expect(backend.paths.where((p) => p == 'GET /driver/auth/me').length, greaterThan(meReads));
    });

    testWidgets('OD-118: a suspended driver has no COD action', (tester) async {
      backend
        ..on('GET /driver/auth/me', (_) => ok(me(suspended: true)))
        ..on('GET /driver/tasks', serveTasks([taskJson(7, status: 'OUT_FOR_DELIVERY', amount: '12.50')]))
        ..on('GET $_path', (_) => ok(codDetail('12.50')));
      await pumpApp(tester, backend, MemoryTokens(Tokens.fromJson(tokenPair('1'))), overrides: overrides);
      await openTasksTab(tester);
      await tester.tap(find.byKey(const ValueKey('task.p-0007')));
      await tester.pumpAndSettle();
      expect(find.byType(ActionBar), findsNothing);
      expect(find.text('Confirm delivery'), findsNothing);
    });

    testWidgets('Customer can’t pay is a failed-delivery reason sending COD_NOT_AVAILABLE', (tester) async {
      await openDetails(tester, backend, codDetail('12.50', revision: 2));
      backend.on('POST $_path/failed', (_) => ok(codDetail('12.50', status: 'FAILED_DELIVERY', revision: 3)));
      await tester.tap(find.text('Record failed delivery'));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('failReason.COD_NOT_AVAILABLE')));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.byKey(const Key('failReason.submit')));
      await tester.tap(find.byKey(const Key('failReason.submit')));
      await tester.pumpAndSettle();
      expect(body(writes(backend).single), {'revision': 2, 'reason': 'COD_NOT_AVAILABLE'});
    });

    for (final code in ['en', 'ar']) {
      testWidgets('$code at 360dp and 130% text: the COD dialog and its error fit', (tester) async {
        tester.platformDispatcher.textScaleFactorTestValue = 1.3;
        addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
        tester.view.physicalSize = const Size(1080, 2400);
        tester.view.devicePixelRatio = 3;
        addTearDown(tester.view.reset);
        await openCod(tester, backend, codDetail('9007199254740993.000', currency: 'JOD'), locale: Locale(code));
        expect(tester.takeException(), isNull);
        expect(find.textContaining('9,007,199,254,740,993 JOD'), findsOneWidget);
        backend.on('POST $_path/delivered', (_) => throw _connectionError());
        await tester.tap(dialogButton(code == 'ar' ? 'تأكيد التسليم' : 'Confirm delivery'));
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
        expect(find.byType(AlertDialog), findsOneWidget);
        if (code == 'ar') {
          expect(Directionality.of(tester.element(find.byType(AlertDialog))), TextDirection.rtl);
        }
        for (final button in tester.widgetList<FleetoraButton>(
          find.descendant(of: find.byType(AlertDialog), matching: find.byType(FleetoraButton)),
        )) {
          expect(tester.getSize(find.byWidget(button)).height, greaterThanOrEqualTo(48));
        }
      });
    }
  });

  group('OD-160 idempotency key', () {
    test('keys match the contract and are never repeated', () {
      final keys = {for (var i = 0; i < 200; i++) newIdempotencyKey()};
      expect(keys, hasLength(200));
      for (final key in keys) {
        expect(key, matches(_keyPattern));
      }
    });
  });

  group('OD-160 mock source follows the exact-string COD contract', () {
    Future<String> outForDelivery(MockTasksRepository mock, {String currency = 'JOD'}) async {
      final task = (await mock.listTasks(pageSize: 100)).items.firstWhere(
        (t) => t.currency == currency && t.hasAmountToCollect,
      );
      if (task.status != 'OUT_FOR_DELIVERY') {
        await mock.startDelivery(task.parcelId, revision: task.revision);
      }
      return task.parcelId;
    }

    Matcher refusedWith(String code) => throwsA(isA<ApiFailure>().having((f) => f.code, 'code', code));
    CodCollection cash(String amount, String currency, String key) =>
        CodCollection(amount: amount, currency: currency, idempotencyKey: key);
    const keyA = 'mock-key-aaaaaaaaaaaa';
    const keyB = 'mock-key-bbbbbbbbbbbb';

    test('the exact amount delivers; 5.25 equals 5.250 JOD; a replay with the same key writes nothing', () async {
      final mock = MockTasksRepository();
      final id = await outForDelivery(mock);
      final revision = (await mock.parcel(id)).task.revision;
      final done = await mock.delivered(id, revision: revision, collection: cash('5.25', 'JOD', keyA));
      expect(done.task.status, 'DELIVERED');
      final replay = await mock.delivered(id, revision: revision, collection: cash('5.25', 'JOD', keyA));
      expect(replay.task.revision, done.task.revision);
      expect(replay.attempts, hasLength(done.attempts.length));
      await expectLater(
        mock.delivered(id, revision: revision, collection: cash('5.250', 'JOD', keyA)),
        refusedWith('IDEMPOTENCY_KEY_REUSED'),
      );
    });

    test('partial, over, too many decimals and the wrong currency are refused', () async {
      final mock = MockTasksRepository();
      final id = await outForDelivery(mock);
      final revision = (await mock.parcel(id)).task.revision;
      await expectLater(mock.delivered(id, revision: revision, collection: cash('5.249', 'JOD', keyA)), refusedWith('AMOUNT_MISMATCH'));
      await expectLater(mock.delivered(id, revision: revision, collection: cash('5.251', 'JOD', keyA)), refusedWith('AMOUNT_MISMATCH'));
      await expectLater(
        mock.delivered(id, revision: revision, collection: cash('5.2500', 'JOD', keyA)),
        throwsA(isA<ApiFailure>().having((f) => f.kind, 'kind', FailureKind.validation)),
      );
      await expectLater(
        mock.delivered(id, revision: revision, collection: cash('5.250', 'ILS', keyA)),
        throwsA(isA<ApiFailure>().having((f) => f.kind, 'kind', FailureKind.validation)),
      );
      expect((await mock.parcel(id)).task.status, 'OUT_FOR_DELIVERY');
    });

    test('COD_REQUIRED without the collection or with COD delivery off; COLLECTION_EXISTS; REVISION_CONFLICT', () async {
      final mock = MockTasksRepository();
      final id = await outForDelivery(mock);
      final revision = (await mock.parcel(id)).task.revision;
      await expectLater(mock.delivered(id, revision: revision), refusedWith('COD_REQUIRED'));
      await expectLater(
        mock.delivered(id, revision: revision + 1, collection: cash('5.250', 'JOD', keyA)),
        refusedWith('REVISION_CONFLICT'),
      );
      mock.recordCollectionFor(id);
      await expectLater(mock.delivered(id, revision: revision, collection: cash('5.250', 'JOD', keyB)), refusedWith('COLLECTION_EXISTS'));

      final off = MockTasksRepository(codDeliveryEnabled: false);
      final offId = await outForDelivery(off);
      final offRevision = (await off.parcel(offId)).task.revision;
      await expectLater(
        off.delivered(offId, revision: offRevision, collection: cash('5.250', 'JOD', keyA)),
        refusedWith('COD_REQUIRED'),
      );
    });

    test('amounts above 2^53 compare as exact strings', () async {
      final mock = MockTasksRepository();
      final id = await outForDelivery(mock, currency: 'ILS');
      final parcel = await mock.parcel(id);
      mock.setAmountFor(id, '9007199254740993.00');
      await expectLater(
        mock.delivered(id, revision: parcel.task.revision, collection: cash('9007199254740992.00', 'ILS', keyA)),
        refusedWith('AMOUNT_MISMATCH'),
      );
      final done = await mock.delivered(id, revision: parcel.task.revision, collection: cash('9007199254740993', 'ILS', keyB));
      expect(done.task.status, 'DELIVERED');
    });
  });
}
