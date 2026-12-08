import 'package:fleetora_core/fleetora_core.dart';
import 'package:fleetora_driver/features/tasks/data/task.dart';
import 'package:fleetora_driver/features/tasks/data/tasks_repository.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/fakes.dart';
import '../support/task_fixtures.dart';

void main() {
  group('ParcelDetail (DRIVER_API_V1 §3.2)', () {
    test('parses Task fields plus parcel facts and attempts', () {
      final detail = ParcelDetail.fromJson(parcelJson(7));
      expect(detail.task.parcelId, 'p-0007');
      expect(detail.task.amountToCollect, '117.00');
      expect(detail.task.pin?.latitude, 32.2227);
      expect(detail.pieces, 2);
      expect(detail.weight, 1.5);
      expect(detail.description, 'Books');
      expect(detail.instructions, 'Ring twice');
      expect(detail.customerNotes, 'After 5 PM');
      expect(detail.merchantName, 'Fictional boutique');
      expect(detail.attempts.single.outcome, 'FAILED');
      expect(detail.attempts.single.reason, 'CUSTOMER_UNREACHABLE');
      expect(detail.attempts.single.createdAt, '2026-12-07T10:00:00.000Z');
    });

    test('a parcel without a full pin has no pin', () {
      expect(
        ParcelDetail.fromJson(parcelJson(1, latitude: null, longitude: null))
            .task
            .pin,
        isNull,
      );
    });

    for (final entry in <String, Object?>{
      'pieces': '2',
      'weight': 'heavy',
      'attempts': null,
      'merchantName': 5,
    }.entries) {
      test('rejects an invalid ${entry.key}', () {
        expect(
          () =>
              ParcelDetail.fromJson({...parcelJson(1), entry.key: entry.value}),
          throwsA(
            isA<ApiFailure>().having(
              (f) => f.kind,
              'kind',
              FailureKind.invalidResponse,
            ),
          ),
        );
      });
    }

    test('rejects an attempt without an ISO instant', () {
      expect(
        () => ParcelDetail.fromJson(
          parcelJson(
            1,
            attempts: [
              {
                'outcome': 'FAILED',
                'reason': null,
                'note': null,
                'createdAt': 'yesterday',
              },
            ],
          ),
        ),
        throwsA(isA<ApiFailure>()),
      );
    });
  });

  group('ApiTasksRepository.parcel', () {
    test('GETs /driver/parcels/:id with the access token', () async {
      final backend = FakeBackend()
        ..on('GET /driver/parcels/p-0007', (_) => ok(parcelJson(7)));
      final client = testClient(
        backend,
        MemoryTokens(Tokens.fromJson(tokenPair('1'))),
      );
      await client.restore();
      final detail = await ApiTasksRepository(client).parcel('p-0007');
      expect(detail.task.parcelId, 'p-0007');
      expect(backend.calls.single.bearer, 'access-1');
    });

    test('404 PARCEL_NOT_FOUND keeps its code', () async {
      final backend = FakeBackend()
        ..on(
          'GET /driver/parcels/p-0009',
          (_) => refuse(404, code: 'PARCEL_NOT_FOUND'),
        );
      final client = testClient(
        backend,
        MemoryTokens(Tokens.fromJson(tokenPair('1'))),
      );
      await client.restore();
      await expectLater(
        ApiTasksRepository(client).parcel('p-0009'),
        throwsA(
          isA<ApiFailure>().having((f) => f.code, 'code', 'PARCEL_NOT_FOUND'),
        ),
      );
    });
  });

  group('MockTasksRepository matches the server contract (OD-136)', () {
    final mock = MockTasksRepository();
    const rank = {'URGENT': 0, 'HIGH': 1, 'NORMAL': 2};

    test(
      'has more than one page of tasks and orders by priority rank',
      () async {
        final all = await mock.listTasks(pageSize: 100);
        expect(all.total, greaterThan(25));
        expect(all.items, hasLength(all.total));
        final ranks = all.items.map((t) => rank[t.priority]!).toList();
        expect(ranks, [...ranks]..sort());
      },
    );

    test('pages are exact: concatenated pages equal one big page', () async {
      final all = (await mock.listTasks(pageSize: 100)).items
          .map((t) => t.parcelId)
          .toList();
      final paged = <String>[];
      for (var page = 1; paged.length < all.length; page++) {
        final result = await mock.listTasks(page: page, pageSize: 2);
        expect(result.total, all.length);
        paged.addAll(result.items.map((t) => t.parcelId));
      }
      expect(paged, all);
      final page2 = await mock.listTasks(page: 2, pageSize: 25);
      expect(page2.items.map((t) => t.parcelId), all.sublist(25));
      expect((await mock.listTasks(page: 99)).items, isEmpty);
    });

    test('a status filter keeps the server order', () async {
      final all = (await mock.listTasks(pageSize: 100)).items;
      for (final status in TaskStatus.values) {
        final filtered = await mock.listTasks(status: status, pageSize: 100);
        expect(
          filtered.items.map((t) => t.parcelId),
          all.where((t) => t.status == status.wire).map((t) => t.parcelId),
        );
      }
    });

    test('every listed task has a detail with the same Task fields', () async {
      for (final task in (await mock.listTasks(pageSize: 100)).items) {
        final detail = await mock.parcel(task.parcelId);
        expect(detail.task.parcelId, task.parcelId);
        expect(detail.task.status, task.status);
        expect(detail.task.amountToCollect, task.amountToCollect);
      }
    });

    test('an unknown parcel is 404 PARCEL_NOT_FOUND', () async {
      await expectLater(
        mock.parcel('missing'),
        throwsA(
          isA<ApiFailure>()
              .having((f) => f.kind, 'kind', FailureKind.notFound)
              .having((f) => f.code, 'code', 'PARCEL_NOT_FOUND'),
        ),
      );
    });
  });
}
