import 'dart:async';

import 'package:dio/dio.dart';
import 'package:fleetora_core/fleetora_core.dart';
import 'package:fleetora_driver/core/clock.dart';
import 'package:fleetora_driver/features/app_config/app_config.dart';
import 'package:fleetora_driver/core/app_info/app_version.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/misc.dart' show Override;
import 'package:flutter_test/flutter_test.dart';

import 'fakes.dart';
import 'task_fixtures.dart';

/// Fixed clock: 2026-12-11 10:00Z is 12:00 PM in Asia/Hebron (winter).
final historyNow = DateTime.utc(2026, 12, 11, 10);

/// A DRIVER_API_V1 §9.1 HistoryItem as the server sends it.
Map<String, Object?> historyJson(
  int n, {
  String status = 'DELIVERED',
  String finalizedAt = '2026-12-11T08:00:00.000000Z',
  String amount = '0.00',
  String currency = 'ILS',
  String? collected,
  String? reason,
  String? recipientName,
  String? tracking,
}) => {
  'id': 'h-${n.toString().padLeft(4, '0')}',
  'parcelId': 'p-${n.toString().padLeft(4, '0')}',
  'trackingNumber': tracking ?? '${2000000000 + n}',
  'status': status,
  'finalizedAt': finalizedAt,
  'recipientName': recipientName ?? 'Recipient $n',
  'destinationLocality': 'Nablus',
  'destinationArea': 'Rafidia',
  'amountToCollect': amount,
  'currency': currency,
  'collectedAmount': collected,
  'collectionMethod': collected == null ? null : 'CASH',
  'failureReason': status == 'FAILED_DELIVERY'
      ? (reason ?? 'CUSTOMER_UNREACHABLE')
      : null,
};

/// Serves `GET /driver/tasks/history` like the server: the given entries are
/// already newest first; status, `q` (name contains, case-insensitive) and
/// paging apply; totals per outcome for the same search; from/to echoed.
Responder serveHistory(
  List<Map<String, Object?>> all, {
  Set<int> failPages = const {},
}) => (call) {
  final page = int.parse(call.query['page'] as String? ?? '1');
  final size = int.parse(call.query['pageSize'] as String? ?? '25');
  if (failPages.contains(page)) return refuse(503);
  final q = (call.query['q'] as String?)?.toLowerCase();
  final searched = [
    for (final item in all)
      if (q == null ||
          (item['recipientName']! as String).toLowerCase().contains(q))
        item,
  ];
  final status = call.query['status'] as String?;
  final matching = [
    for (final item in searched)
      if (status == null || item['status'] == status) item,
  ];
  int count(String s) => searched.where((i) => i['status'] == s).length;
  return ok({
    'items': matching.skip((page - 1) * size).take(size).toList(),
    'total': matching.length,
    'totals': {
      'all': searched.length,
      'delivered': count('DELIVERED'),
      'failed': count('FAILED_DELIVERY'),
    },
    'page': page,
    'pageSize': size,
    'from': call.query['from'],
    'to': call.query['to'],
  });
};

Map<String, Object?> daySummaryJson({
  int assigned = 2,
  int outForDelivery = 1,
  int delivered = 2,
  int failed = 1,
  String expected = '187.50',
  String collected = '480.00',
  int codDeliveries = 1,
}) => {
  'date': '2026-12-11',
  'timeZone': 'Asia/Hebron',
  'assigned': assigned,
  'outForDelivery': outForDelivery,
  'deliveredToday': delivered,
  'failedToday': failed,
  'cod': {
    'currency': 'ILS',
    'expectedOpen': expected,
    'collectedToday': collected,
    'codDeliveriesToday': codDeliveries,
  },
};

/// App config as the server sends it (DRIVER_API_V1 §9.4).
Map<String, Object?> appConfigJson({
  String? androidMin,
  String? androidLatest,
  bool cod = true,
  String? storeUrl,
}) => {
  'android': {
    'minSupportedVersion': androidMin,
    'latestVersion': androidLatest,
    'storeUrl': ?storeUrl,
  },
  'ios': {'minSupportedVersion': null, 'latestVersion': null},
  'flags': {'codDeliveryEnabled': cod},
};

/// A signed-in driver with tasks, history, summary and config served.
void serveDriver(
  FakeBackend backend, {
  List<Map<String, Object?>> history = const [],
  Map<String, Object?>? summary,
  Map<String, Object?>? config,
  List<Map<String, Object?>>? tasks,
}) {
  backend
    ..on('GET /driver/auth/me', (_) => ok(me()))
    ..on(
      'GET /driver/location/sharing',
      (_) => ok({'sharing': false, 'revision': 0}),
    )
    ..on('GET /driver/tasks', serveTasks(tasks ?? [taskJson(1), taskJson(2)]))
    ..on('GET /driver/tasks/history', serveHistory(history))
    ..on('GET /driver/summary/day', (_) => ok(summary ?? daySummaryJson()))
    ..on('GET $appConfigPath', (_) => ok(config ?? appConfigJson()));
}

/// Overrides for these tests: the fixed clock and an installed version.
List<Override> historyOverrides({
  DateTime Function()? now,
  String? installed = '0.1.0',
}) => [
  clockProvider.overrideWithValue(now ?? () => historyNow),
  installedVersionProvider.overrideWith(
    (ref) async => installed == null ? null : (name: installed, build: '1'),
  ),
];

Future<void> pumpDriver(
  WidgetTester tester,
  FakeBackend backend, {
  Locale locale = const Locale('en'),
  List<Override> overrides = const [],
  DateTime Function()? now,
  String? installed = '0.1.0',
}) async {
  await pumpApp(
    tester,
    backend,
    MemoryTokens(Tokens.fromJson(tokenPair('1'))),
    locale: locale,
    overrides: [
      ...historyOverrides(now: now, installed: installed),
      ...overrides,
    ],
  );
}

/// Opens the History tab (index 1 of the bar, OD-174).
Future<void> openHistory(WidgetTester tester) async {
  await tester.tap(find.byKey(const Key('shell.nav.1')));
  await tester.pumpAndSettle();
}

/// A responder that never answers until [gate] completes.
Responder held(Completer<void> gate, ResponseBody Function() answer) =>
    (_) async {
      await gate.future;
      return answer();
    };
