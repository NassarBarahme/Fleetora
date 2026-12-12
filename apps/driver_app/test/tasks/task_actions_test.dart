import 'dart:async';
import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:fleetora_core/fleetora_core.dart';
import 'package:fleetora_driver/app/localization/generated/app_localizations.dart';
import 'package:fleetora_driver/features/tasks/data/task.dart';
import 'package:fleetora_driver/features/tasks/data/tasks_repository.dart';
import 'package:fleetora_driver/features/tasks/task_actions.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/fakes.dart';
import '../support/ui.dart';
import '../support/task_fixtures.dart';
import 'task_details_test.dart' show openDetails, overrides;

const _path = '/driver/parcels/p-0007';

Map<String, Object?> body(Call call) => switch (call.body) {
  final String text => jsonDecode(text) as Map<String, Object?>,
  final Map<String, Object?> map => map,
  _ => const {},
};

Task task(String status, {String amount = '0.00'}) =>
    Task.fromJson(taskJson(7, status: status, amount: amount));

/// The details of parcel 7 in [status], with nothing to collect by default.
Map<String, Object?> detail(String status, {String amount = '0.00', int revision = 1}) =>
    {...parcelJson(7, status: status), 'amountToCollect': amount, 'revision': revision};

List<Call> writes(FakeBackend backend) => [
  for (final call in backend.calls)
    if (call.method == 'POST' && call.path.startsWith('$_path/')) call,
];

Finder dialogButton(String label) => find.descendant(
  of: find.byType(AlertDialog),
  matching: find.widgetWithText(FleetoraButton, label),
);

Future<void> confirmDialog(
  WidgetTester tester,
  String label, {
  bool settle = true,
}) async {
  expect(find.byType(AlertDialog), findsOneWidget);
  await tester.tap(dialogButton(label));
  if (settle) await tester.pumpAndSettle();
}

void main() {
  group('action plan (DESIGN_SYSTEM_MOBILE §8.2, DRIVER_API_V1 §4)', () {
    test('one primary per status; failed is the OUT_FOR_DELIVERY secondary', () {
      for (final status in ['ASSIGNED', 'FAILED_DELIVERY']) {
        final plan = actionPlanFor(task(status), suspended: false)!;
        expect(plan.primary, DriverAction.startDelivery);
        expect(plan.secondary, isNull);
      }
      final out = actionPlanFor(task('OUT_FOR_DELIVERY'), suspended: false)!;
      expect(out.primary, DriverAction.delivered);
      expect(out.secondary, DriverAction.failed);
      // OD-160 replaces OD-132: a COD parcel offers the same enabled pair.
      final cod = actionPlanFor(task('OUT_FOR_DELIVERY', amount: '0.01'), suspended: false)!;
      expect(cod.primary, DriverAction.delivered);
      expect(cod.secondary, DriverAction.failed);
      expect(actionPlanFor(task('DELIVERED'), suspended: false), isNull);
    });

    test('OD-118: a suspended driver gets no actions in any status', () {
      for (final status in ['ASSIGNED', 'OUT_FOR_DELIVERY', 'FAILED_DELIVERY']) {
        expect(actionPlanFor(task(status), suspended: true), isNull);
      }
    });
  });

  group('error mapping (DRIVER_API_V1 §5)', () {
    const cases = <String, (String, bool, bool)>{
      // code: (copy key, reloads, refreshes identity)
      'REVISION_CONFLICT': ('action_changedReloaded', true, false),
      'INVALID_TRANSITION': ('error_invalidTransition', true, false),
      // OD-160: cash delivery is off for the company; reloading changes nothing.
      'COD_REQUIRED': ('error_codNotEnabled', false, false),
      'AMOUNT_MISMATCH': ('action_amountChanged', true, false),
      'COLLECTION_EXISTS': ('action_collectionExists', true, false),
      'IDEMPOTENCY_KEY_REUSED': ('action_requestReused', true, false),
      'PARCEL_NOT_FOUND': ('error_parcelNotFound', true, false),
      'DRIVER_SUSPENDED': ('error_driverSuspended', false, true),
      'DRIVER_OFFBOARDED': ('error_driverOffboarded', false, true),
    };
    test('every machine code has a next step and AR/EN copy', () {
      final en = lookupAppLocalizations(const Locale('en'));
      final ar = lookupAppLocalizations(const Locale('ar'));
      cases.forEach((code, expected) {
        final failure = actionFailureOf(
          ApiFailure(FailureKind.conflict, status: 409, code: code),
        );
        expect(failure.messageKey, expected.$1, reason: code);
        expect(failure.reload, expected.$2, reason: code);
        expect(failure.refreshIdentity, expected.$3, reason: code);
        expect(en.text(failure.messageKey), isNotEmpty);
        expect(ar.text(failure.messageKey), isNotEmpty);
      });
    });

    test('network and server errors are unknown outcomes that reload', () {
      for (final kind in [FailureKind.network, FailureKind.server]) {
        final failure = actionFailureOf(ApiFailure(kind));
        expect(failure.messageKey, 'action_unknownOutcome');
        expect(failure.reload, isTrue);
      }
    });

    test('429 keeps the Retry-After seconds and does not reload', () {
      final failure = actionFailureOf(
        const ApiFailure(FailureKind.rateLimited, status: 429, retryAfterSeconds: 7),
      );
      expect(failure.reload, isFalse);
      final en = lookupAppLocalizations(const Locale('en'));
      expect(actionFailureText(failure, en.text), contains('7'));
    });
  });

  group('Task details actions', () {
    late FakeBackend backend;
    setUp(() => backend = FakeBackend());

    testWidgets('Start delivery asks first; Cancel sends nothing; Confirm sends the revision once and refreshes', (
      tester,
    ) async {
      var current = detail('ASSIGNED');
      await openDetails(tester, backend, current);
      backend
        ..on('GET $_path', (_) => ok(current))
        ..on('POST $_path/start-delivery', (call) {
          current = detail('OUT_FOR_DELIVERY', revision: 2);
          return ok(current);
        });
      expect(find.byType(ActionBar), findsOneWidget);
      expect(find.text('Record failed delivery'), findsNothing);
      await tester.tap(find.text('Start delivery'));
      await tester.pumpAndSettle();
      // Cancel comes first in the dialog and sends nothing.
      await confirmDialog(tester, 'Cancel');
      expect(writes(backend), isEmpty);

      final listReads = backend.paths.where((p) => p == 'GET /driver/tasks').length;
      await tester.tap(find.text('Start delivery'));
      await tester.pumpAndSettle();
      expect(find.textContaining('The parcel moves to Out for delivery and is in your custody.'), findsOneWidget);
      await confirmDialog(tester, 'Start delivery');
      expect(writes(backend), hasLength(1));
      expect(body(writes(backend).single), {'revision': 1});
      expect(find.textContaining('Delivery started.'), findsOneWidget);
      // Reloaded parcel; the paused list reloads when it is shown again.
      expect(find.text('Confirm delivery'), findsOneWidget);
      await tester.pageBack();
      await tester.pumpAndSettle();
      expect(
        backend.paths.where((p) => p == 'GET /driver/tasks').length,
        greaterThan(listReads),
      );
    });

    testWidgets('OD-160: Confirm delivery is enabled when there is an amount to collect and asks first', (
      tester,
    ) async {
      await openDetails(tester, backend, detail('OUT_FOR_DELIVERY', amount: '117.00'));
      expect(
        find.text('Collection isn’t available in this version — contact operations'),
        findsNothing,
      );
      await tester.tap(find.text('Confirm delivery'));
      await tester.pumpAndSettle();
      expect(find.byType(AlertDialog), findsOneWidget);
      expect(
        find.textContaining('Collect ${String.fromCharCode(0x2066)}117 ₪${String.fromCharCode(0x2069)} in cash'),
        findsOneWidget,
      );
      await confirmDialog(tester, 'Cancel');
      expect(writes(backend), isEmpty);
      // The secondary stays available.
      final secondary = tester.widget<FleetoraButton>(
        find.descendant(
          of: find.byKey(const Key('actionBar.secondary')),
          matching: find.byType(FleetoraButton),
        ),
      );
      expect(secondary.onPressed, isNotNull);
    });

    testWidgets('Confirm delivery with nothing to collect sends delivered with the revision', (
      tester,
    ) async {
      await openDetails(tester, backend, detail('OUT_FOR_DELIVERY', revision: 4));
      backend.on(
        'POST $_path/delivered',
        (_) => ok(detail('DELIVERED', revision: 5)),
      );
      await tester.tap(find.text('Confirm delivery'));
      await tester.pumpAndSettle();
      await confirmDialog(tester, 'Confirm delivery');
      expect(body(writes(backend).single), {'revision': 4});
      expect(find.textContaining('Delivery confirmed.'), findsOneWidget);
    });

    testWidgets('Record failed delivery: the §6 reasons, OTHER needs a note, the sheet is the confirmation', (
      tester,
    ) async {
      await openDetails(tester, backend, detail('OUT_FOR_DELIVERY', revision: 3));
      backend.on(
        'POST $_path/failed',
        (_) => ok(detail('FAILED_DELIVERY', revision: 4)),
      );
      await tester.tap(find.text('Record failed delivery'));
      await tester.pumpAndSettle();
      for (final label in [
        'Customer unreachable',
        'Customer not available',
        'Customer refused the parcel',
        'Customer asked for another time',
        'Wrong address',
        'Address not accessible',
        'Customer cannot pay the amount',
        'Parcel damaged',
        'Other (note required)',
      ]) {
        expect(find.text(label), findsOneWidget, reason: label);
      }
      FleetoraButton submit() => tester.widget<FleetoraButton>(
        find.byKey(const Key('failReason.submit')),
      );
      expect(submit().onPressed, isNull);
      await tester.ensureVisible(find.byKey(const Key('failReason.OTHER')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('failReason.OTHER')));
      await tester.pumpAndSettle();
      expect(submit().onPressed, isNull);
      expect(find.text('Write a note that explains the reason.'), findsOneWidget);
      await tester.enterText(find.byKey(const Key('failReason.note')), '  Gate locked  ');
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.byKey(const Key('failReason.submit')));
      await tester.tap(find.byKey(const Key('failReason.submit')));
      await tester.pumpAndSettle();
      expect(body(writes(backend).single), {
        'revision': 3,
        'reason': 'OTHER',
        'note': 'Gate locked',
      });
      expect(find.textContaining('Failed delivery recorded.'), findsOneWidget);
    });

    testWidgets('cancelling the reason sheet sends nothing', (tester) async {
      await openDetails(tester, backend, detail('OUT_FOR_DELIVERY'));
      await tester.tap(find.text('Record failed delivery'));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('failReason.CUSTOMER_REFUSED')));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('Cancel').last);
      await tester.tap(find.text('Cancel').last);
      await tester.pumpAndSettle();
      expect(writes(backend), isEmpty);
    });

    testWidgets('409 REVISION_CONFLICT reloads, says what changed and never replays', (
      tester,
    ) async {
      await openDetails(tester, backend, detail('ASSIGNED'));
      backend
        ..on('POST $_path/start-delivery', (_) => refuse(409, code: 'REVISION_CONFLICT'))
        ..on('GET $_path', (_) => ok(detail('OUT_FOR_DELIVERY', revision: 2)));
      await tester.tap(find.text('Start delivery'));
      await tester.pumpAndSettle();
      await confirmDialog(tester, 'Start delivery');
      expect(writes(backend), hasLength(1));
      expect(
        find.textContaining(
          'This parcel changed and was reloaded. Check it, then try again. It is now: Out for delivery.'),
        findsOneWidget,
      );
      // The reloaded parcel offers its own actions with the new revision.
      expect(find.text('Confirm delivery'), findsOneWidget);
      await tester.pump(const Duration(seconds: 5));
      expect(writes(backend), hasLength(1));
    });

    testWidgets('no double submit: the bar stays disabled while the write is in flight', (
      tester,
    ) async {
      final gate = Completer<void>();
      await openDetails(tester, backend, detail('ASSIGNED'));
      backend.on('POST $_path/start-delivery', (_) async {
        await gate.future;
        return ok(detail('OUT_FOR_DELIVERY', revision: 2));
      });
      await tester.tap(find.text('Start delivery'));
      await tester.pumpAndSettle();
      await confirmDialog(tester, 'Start delivery', settle: false);
      await tester.pump(const Duration(milliseconds: 100));
      // The dialog is pending: confirming again does nothing, the bar is off.
      await tester.tap(dialogButton('Start delivery'), warnIfMissed: false);
      await tester.pump(const Duration(milliseconds: 100));
      final primary = find.descendant(
        of: find.byKey(const Key('actionBar.primary')),
        matching: find.byType(FleetoraButton),
      );
      expect(tester.widget<FleetoraButton>(primary).onPressed, isNull);
      expect(writes(backend), hasLength(1));
      gate.complete();
      await tester.pumpAndSettle();
      expect(writes(backend), hasLength(1));
    });

    for (final (status, code, retry, expected) in [
      (409, 'COD_REQUIRED', null, 'Cash delivery isn’t enabled for your company yet. Contact your company.'),
      (409, 'INVALID_TRANSITION', null, 'This action is not allowed for the parcel\'s current status.'),
      (404, 'PARCEL_NOT_FOUND', null, 'This parcel is not assigned to you.'),
      (403, 'DRIVER_SUSPENDED', null, 'Your account is suspended. Contact your company.'),
      (429, null, 9, 'Too many attempts. Try again in 9 seconds.'),
    ]) {
      testWidgets('${code ?? status} shows its message with the right next step', (
        tester,
      ) async {
        await openDetails(tester, backend, detail('OUT_FOR_DELIVERY'));
        backend.on(
          'POST $_path/delivered',
          (_) => refuse(status, code: code, retryAfterSeconds: retry),
        );
        final meReads = backend.paths.where((p) => p == 'GET /driver/auth/me').length;
        final parcelReads = backend.paths.where((p) => p == 'GET $_path').length;
        await tester.tap(find.text('Confirm delivery'));
        await tester.pumpAndSettle();
        await confirmDialog(tester, 'Confirm delivery');
        expect(find.byType(AlertDialog), findsNothing);
        expect(
          find.descendant(
            of: find.byKey(const Key('details.actionNotice')),
            matching: find.textContaining(expected),
          ),
          findsOneWidget,
        );
        final reloaded = backend.paths.where((p) => p == 'GET $_path').length > parcelReads;
        expect(reloaded, code != 'DRIVER_SUSPENDED' && code != 'COD_REQUIRED' && status != 429);
        expect(
          backend.paths.where((p) => p == 'GET /driver/auth/me').length > meReads,
          code == 'DRIVER_SUSPENDED',
        );
        expect(writes(backend), hasLength(1));
      });
    }

    testWidgets('a network failure reloads and, when nothing changed, says it was not saved', (
      tester,
    ) async {
      await openDetails(tester, backend, detail('ASSIGNED'));
      backend.on(
        'POST $_path/start-delivery',
        (_) => throw DioException(
          requestOptions: RequestOptions(),
          type: DioExceptionType.connectionError,
        ),
      );
      await tester.tap(find.text('Start delivery'));
      await tester.pumpAndSettle();
      await confirmDialog(tester, 'Start delivery');
      expect(
        find.textContaining('The action was not saved. Check your connection and try again.'),
        findsOneWidget,
      );
      expect(writes(backend), hasLength(1));
    });

    testWidgets('DRIVER_OFFBOARDED moves to the closed-account screen', (tester) async {
      await openDetails(tester, backend, detail('ASSIGNED'));
      backend
        ..on('POST $_path/start-delivery', (_) => refuse(403, code: 'DRIVER_OFFBOARDED'))
        ..on('GET /driver/auth/me', (_) => ok(me(offboarded: true)));
      await tester.tap(find.text('Start delivery'));
      await tester.pumpAndSettle();
      await confirmDialog(tester, 'Start delivery');
      expect(find.text('Log out'), findsOneWidget);
      expect(find.byType(ActionBar), findsNothing);
    });

    testWidgets('OD-118: a suspended driver sees no actions', (tester) async {
      backend.on('GET /driver/auth/me', (_) => ok(me(suspended: true)));
      backend
        ..on('GET /driver/tasks', serveTasks([taskJson(7, status: 'OUT_FOR_DELIVERY')]))
        ..on('GET $_path', (_) => ok(detail('OUT_FOR_DELIVERY')));
      await pumpApp(
        tester,
        backend,
        MemoryTokens(Tokens.fromJson(tokenPair('1'))),
        overrides: overrides,
      );
      await openTasksTab(tester);
      await tester.ensureVisible(find.byKey(const ValueKey('task.p-0007')));
      await tester.tap(find.byKey(const ValueKey('task.p-0007')));
      await tester.pumpAndSettle();
      expect(find.byType(ActionBar), findsNothing);
      expect(find.textContaining('Your account is suspended.'), findsWidgets);
    });

    for (final code in ['en', 'ar']) {
      testWidgets('$code at 360dp and 200% text: action bar, reason and sheet fit', (
        tester,
      ) async {
        tester.platformDispatcher.textScaleFactorTestValue = 2;
        addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
        tester.view.physicalSize = const Size(1080, 2400);
        tester.view.devicePixelRatio = 3;
        addTearDown(tester.view.reset);
        await openDetails(
          tester,
          backend,
          detail('OUT_FOR_DELIVERY', amount: '117.00'),
          locale: Locale(code),
        );
        expect(tester.takeException(), isNull);
        expect(find.text(code == 'ar' ? 'تأكيد التسليم' : 'Confirm delivery'), findsOneWidget);
        if (code == 'ar') {
          expect(
            Directionality.of(tester.element(find.byType(ActionBar))),
            TextDirection.rtl,
          );
        }
        await tester.tap(find.text(code == 'ar' ? 'تسجيل تعذر التسليم' : 'Record failed delivery'));
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
        expect(
          find.text(code == 'ar' ? 'سبب آخر (الملاحظة مطلوبة)' : 'Other (note required)'),
          findsOneWidget,
        );
      });
    }
  });

  group('mock source writes follow the server rules', () {
    test('transitions, revision, COD_REQUIRED and OTHER note', () async {
      final mock = MockTasksRepository();
      final assigned = (await mock.listTasks(status: TaskStatus.assigned)).items.first;
      await expectLater(
        mock.startDelivery(assigned.parcelId, revision: assigned.revision + 1),
        throwsA(isA<ApiFailure>().having((f) => f.code, 'code', 'REVISION_CONFLICT')),
      );
      final started = await mock.startDelivery(assigned.parcelId, revision: assigned.revision);
      expect(started.task.status, 'OUT_FOR_DELIVERY');
      expect(started.task.revision, assigned.revision + 1);
      await expectLater(
        mock.startDelivery(assigned.parcelId, revision: started.task.revision),
        throwsA(isA<ApiFailure>().having((f) => f.code, 'code', 'INVALID_TRANSITION')),
      );
      if (started.task.hasAmountToCollect) {
        await expectLater(
          mock.delivered(assigned.parcelId, revision: started.task.revision),
          throwsA(isA<ApiFailure>().having((f) => f.code, 'code', 'COD_REQUIRED')),
        );
      }
      await expectLater(
        mock.failed(assigned.parcelId, revision: started.task.revision, reason: 'OTHER'),
        throwsA(isA<ApiFailure>().having((f) => f.kind, 'kind', FailureKind.validation)),
      );
      final failed = await mock.failed(
        assigned.parcelId,
        revision: started.task.revision,
        reason: 'DAMAGED',
      );
      expect(failed.task.status, 'FAILED_DELIVERY');
      expect(failed.attempts.last.reason, 'DAMAGED');
    });
  });
}
