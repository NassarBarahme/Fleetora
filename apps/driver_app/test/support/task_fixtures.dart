import 'package:dio/dio.dart';
import 'package:fleetora_driver/features/tasks/data/task.dart';
import 'package:fleetora_driver/features/tasks/task_search.dart';

import 'fakes.dart';

/// A DRIVER_API_V1 §3.2 Task as the server sends it.
Map<String, Object?> taskJson(
  int n, {
  String status = 'ASSIGNED',
  String priority = 'NORMAL',
  String amount = '0.00',
  String currency = 'ILS',
  String? recipientName,
  String? scheduledAt,
}) => {
  'parcelId': 'p-${n.toString().padLeft(4, '0')}',
  'kind': 'DELIVERY',
  'trackingNumber': '${1000000000 + n}',
  'status': status,
  'priority': priority,
  'recipientName': recipientName ?? 'Recipient $n',
  'recipientPhone': '+970599123456',
  'secondaryPhone': null,
  'destination': 'Nablus, Rafidia Street $n',
  'destinationLocality': 'Nablus',
  'destinationArea': 'Rafidia',
  'destinationLandmark': null,
  'latitude': null,
  'longitude': null,
  'amountToCollect': amount,
  'currency': currency,
  'attemptCount': 0,
  'scheduledAt': scheduledAt,
  'revision': 1,
};

/// The §3.2 ParcelDetail of [taskJson] with every detail field set.
Map<String, Object?> parcelJson(
  int n, {
  String status = 'FAILED_DELIVERY',
  double? latitude = 32.2227,
  double? longitude = 35.2621,
  List<Map<String, Object?>>? attempts,
}) => {
  ...taskJson(n, status: status, amount: '117.00'),
  'secondaryPhone': '+972521234567',
  'destinationLandmark': 'Near the mosque',
  'latitude': latitude,
  'longitude': longitude,
  'attemptCount': 1,
  'pieces': 2,
  'weight': 1.5,
  'description': 'Books',
  'instructions': 'Ring twice',
  'customerNotes': 'After 5 PM',
  'merchantName': 'Fictional boutique',
  'attempts':
      attempts ??
      [
        {
          'outcome': 'FAILED',
          'reason': 'CUSTOMER_UNREACHABLE',
          'note': 'No answer',
          'createdAt': '2026-12-07T10:00:00.000Z',
        },
      ],
};

/// Serves `GET /driver/tasks` from [all] exactly like the server: optional
/// status filter, the given (already server-ordered) sequence, page/pageSize.
Responder serveTasks(
  List<Map<String, Object?>> all, {
  Set<int> failPages = const {},
}) => (call) {
  final page = int.parse(call.query['page'] as String? ?? '1');
  final size = int.parse(call.query['pageSize'] as String? ?? '25');
  if (failPages.contains(page)) return refuse(503);
  final status = call.query['status'] as String?;
  // v1.1 `q` (DRIVER_API_V1 §9.2): the server matches; this fake uses the
  // app's old loaded-tasks matcher as a stand-in and enforces 2..64.
  final q = call.query['q'] as String?;
  if (q != null && (q.trim().length < 2 || q.trim().length > 64)) {
    return refuse(400);
  }
  final matching = [
    for (final task in all)
      if ((status == null || task['status'] == status) &&
          (q == null || matchesTask(Task.fromJson(task), q)))
        task,
  ];
  return pageResponse(matching, page, size);
};

ResponseBody pageResponse(
  List<Map<String, Object?>> matching,
  int page,
  int size,
) => ok({
  'items': matching.skip((page - 1) * size).take(size).toList(),
  'total': matching.length,
  'page': page,
  'pageSize': size,
});
