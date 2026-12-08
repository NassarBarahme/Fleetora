import 'package:fleetora_core/fleetora_core.dart';
import 'package:fleetora_driver/features/tasks/data/task.dart';
import 'package:fleetora_driver/features/tasks/data/tasks_repository.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/fakes.dart';

Map<String, Object?> taskJson({String status = 'ASSIGNED'}) => {
  'parcelId': '6f1c2a4e-1b7e-4c55-9d1e-2f3a4b5c6d7e',
  'kind': 'DELIVERY',
  'trackingNumber': '1234567890',
  'status': status,
  'priority': 'NORMAL',
  'recipientName': 'Rana Odeh',
  'recipientPhone': '+970599123456',
  'secondaryPhone': null,
  'destination': 'Hebron, Ein Sara, near the mosque',
  'destinationLocality': 'Hebron',
  'destinationArea': 'Ein Sara',
  'destinationLandmark': 'Near the mosque',
  'latitude': 31.53,
  'longitude': 35.1,
  'amountToCollect': '0.00',
  'currency': 'ILS',
  'attemptCount': 0,
  'scheduledAt': '2026-12-07T10:00:00.000Z',
  'revision': 3,
};

void main() {
  group('Task', () {
    test('parses the DRIVER_API_V1 §3.2 Task shape', () {
      final task = Task.fromJson(taskJson());
      expect(task.parcelId, startsWith('6f1c'));
      expect(task.kind, 'DELIVERY');
      expect(task.status, 'ASSIGNED');
      expect(task.amountToCollect, '0.00');
      expect(task.latitude, 31.53);
      expect(task.longitude, 35.1);
      expect(task.revision, 3);
      expect(task.hasAmountToCollect, isFalse);
      expect(
        Task.fromJson({...taskJson(), 'amountToCollect': '12.50'})
            .hasAmountToCollect,
        isTrue,
      );
    });

    for (final entry in <String, Object?>{
      'revision': '3',
      'amountToCollect': 12.5,
      'currency': 'GBP',
      'parcelId': null,
      'attemptCount': null,
    }.entries) {
      test('rejects an invalid ${entry.key}', () {
        expect(
          () => Task.fromJson({...taskJson(), entry.key: entry.value}),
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
  });

  group('ApiTasksRepository', () {
    test(
      'GETs /driver/tasks with status and paging and parses the page',
      () async {
        final backend = FakeBackend()
          ..on(
            'GET /driver/tasks',
            (_) => ok({
              'items': [taskJson(status: 'OUT_FOR_DELIVERY')],
              'total': 1,
              'page': 2,
              'pageSize': 10,
            }),
          );
        final client = testClient(
          backend,
          MemoryTokens(Tokens.fromJson(tokenPair('1'))),
        );
        await client.restore();
        final page = await ApiTasksRepository(
          client,
        ).listTasks(status: TaskStatus.outForDelivery, page: 2, pageSize: 10);
        final call = backend.calls.single;
        expect(call.query, {
          'status': 'OUT_FOR_DELIVERY',
          'page': '2',
          'pageSize': '10',
        });
        expect(call.bearer, 'access-1');
        expect(page.total, 1);
        expect(page.items.single.status, 'OUT_FOR_DELIVERY');
      },
    );

    test('surfaces 403 DRIVER_OFFBOARDED as a failure with its code', () async {
      final backend = FakeBackend()
        ..on(
          'GET /driver/tasks',
          (_) => refuse(403, code: 'DRIVER_OFFBOARDED'),
        );
      final client = testClient(
        backend,
        MemoryTokens(Tokens.fromJson(tokenPair('1'))),
      );
      await client.restore();
      await expectLater(
        ApiTasksRepository(client).listTasks(),
        throwsA(
          isA<ApiFailure>().having((f) => f.code, 'code', 'DRIVER_OFFBOARDED'),
        ),
      );
    });
  });

  group('MockTasksRepository', () {
    test('returns valid Task shapes that pass the same parser', () async {
      final first = await MockTasksRepository().listTasks();
      expect(first.page, 1);
      expect(first.pageSize, 25);
      expect(first.items, hasLength(25));
      // Every task, in one page, to check each shape.
      final page = await MockTasksRepository().listTasks(pageSize: 100);
      expect(page.items, isNotEmpty);
      expect(page.total, page.items.length);
      for (final task in page.items) {
        expect(TaskStatus.values.map((s) => s.wire), contains(task.status));
        expect(
          () => formatMoney(task.amountToCollect, task.currency),
          returnsNormally,
        );
      }
    });

    test('filters by status and pages like the API', () async {
      final repository = MockTasksRepository();
      final failed = await repository.listTasks(
        status: TaskStatus.failedDelivery,
      );
      expect(failed.items.every((t) => t.status == 'FAILED_DELIVERY'), isTrue);
      final all = await repository.listTasks();
      final second = await repository.listTasks(page: 2, pageSize: 1);
      expect(second.items.single.parcelId, all.items[1].parcelId);
      expect(second.total, all.total);
    });

    test('rejects paging outside the contract range like the API', () async {
      final repository = MockTasksRepository();
      for (final (page, size) in [(0, 25), (1, 0), (1, 101)]) {
        await expectLater(
          repository.listTasks(page: page, pageSize: size),
          throwsA(
            isA<ApiFailure>().having(
              (f) => f.kind,
              'kind',
              FailureKind.validation,
            ),
          ),
        );
      }
    });
  });

  group('tasks source flag', () {
    test('defaults to the API and accepts mock outside release builds', () {
      expect(parseTasksSource('', release: false), TasksSource.api);
      expect(parseTasksSource('api', release: true), TasksSource.api);
      expect(parseTasksSource('mock', release: false), TasksSource.mock);
    });

    test('refuses mock data in release builds and unknown values', () {
      expect(parseTasksSource('mock', release: true), isNull);
      expect(parseTasksSource('fake', release: false), isNull);
    });

    test('selects the repository implementation by the flag', () {
      final backend = FakeBackend();
      final mock = testContainer(
        backend,
        MemoryTokens(),
        tasksSource: TasksSource.mock,
      );
      final api = testContainer(backend, MemoryTokens());
      addTearDown(mock.dispose);
      addTearDown(api.dispose);
      expect(mock.read(tasksRepositoryProvider), isA<MockTasksRepository>());
      expect(api.read(tasksRepositoryProvider), isA<ApiTasksRepository>());
    });
  });
}
