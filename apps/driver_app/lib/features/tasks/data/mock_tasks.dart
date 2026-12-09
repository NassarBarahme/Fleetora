/// Fictional sample parcels for `DRIVER_TASKS_SOURCE=mock` (never in release).
///
/// Each entry is a DRIVER_API_V1 §3.2 ParcelDetail plus `createdAt`, which the
/// server uses for ordering but never sends. [mockParcelsInServerOrder]
/// applies the OD-136 server order; the app itself never sorts.
library;

const _taskKeys = [
  'parcelId',
  'kind',
  'trackingNumber',
  'status',
  'priority',
  'recipientName',
  'recipientPhone',
  'secondaryPhone',
  'destination',
  'destinationLocality',
  'destinationArea',
  'destinationLandmark',
  'latitude',
  'longitude',
  'amountToCollect',
  'currency',
  'attemptCount',
  'scheduledAt',
  'revision',
];

const List<Map<String, Object?>> _handwritten = [
  {
    'parcelId': '00000000-0000-4000-8000-000000000001',
    'createdAt': '2026-12-01T08:00:00Z',
    'kind': 'DELIVERY',
    'trackingNumber': '1000000001',
    'status': 'ASSIGNED',
    'priority': 'URGENT',
    'recipientName': 'Rana Odeh',
    'recipientPhone': '+970599123456',
    'secondaryPhone': null,
    'destination': 'Hebron, Ein Sara, near the mosque',
    'destinationLocality': 'Hebron',
    'destinationArea': 'Ein Sara',
    'destinationLandmark': 'Near the mosque',
    'latitude': 31.5326,
    'longitude': 35.0998,
    'amountToCollect': '12.50',
    'currency': 'ILS',
    'attemptCount': 0,
    'scheduledAt': '2026-12-07T10:00:00.000Z',
    'revision': 1,
    'pieces': 1,
    'weight': 0.8,
    'description': 'Embroidered abaya',
    'instructions': 'Call before arriving',
    'customerNotes': null,
    'merchantName': 'Sample boutique',
    'attempts': <Map<String, Object?>>[],
  },
  {
    'parcelId': '00000000-0000-4000-8000-000000000002',
    'createdAt': '2026-12-01T08:05:00Z',
    'kind': 'DELIVERY',
    // A legacy number, as most seeded and older parcels carry (shown as-is).
    'trackingNumber': 'FL-2C9C8E534FEC4B369E633E2EF7E34AA1',
    'status': 'OUT_FOR_DELIVERY',
    'priority': 'NORMAL',
    'recipientName': 'Omar Saleh',
    'recipientPhone': '+972521234567',
    'secondaryPhone': '+970569876543',
    'destination': 'Bethlehem, Beit Sahour',
    'destinationLocality': 'Bethlehem',
    'destinationArea': 'Beit Sahour',
    'destinationLandmark': null,
    'latitude': null,
    'longitude': null,
    'amountToCollect': '0.00',
    'currency': 'ILS',
    'attemptCount': 0,
    'scheduledAt': null,
    'revision': 4,
    'pieces': 2,
    'weight': null,
    'description': 'Books',
    'instructions': null,
    'customerNotes': 'After 5 PM',
    'merchantName': 'Sample bookshop',
    'attempts': <Map<String, Object?>>[],
  },
  {
    'parcelId': '00000000-0000-4000-8000-000000000003',
    'createdAt': '2026-12-02T09:00:00Z',
    'kind': 'DELIVERY',
    'trackingNumber': null,
    'status': 'FAILED_DELIVERY',
    'priority': 'HIGH',
    'recipientName': null,
    'recipientPhone': null,
    'secondaryPhone': null,
    'destination': 'Ramallah, Al-Bireh',
    'destinationLocality': 'Ramallah',
    'destinationArea': 'Al-Bireh',
    'destinationLandmark': 'Opposite the municipality',
    'latitude': 31.9038,
    'longitude': 35.2034,
    'amountToCollect': '5.250',
    'currency': 'JOD',
    'attemptCount': 1,
    'scheduledAt': null,
    'revision': 7,
    'pieces': 1,
    'weight': 2.5,
    'description': 'Headphones',
    'instructions': 'Ring twice',
    'customerNotes': null,
    'merchantName': 'Sample electronics',
    'attempts': [
      {
        'outcome': 'FAILED',
        'reason': 'CUSTOMER_UNREACHABLE',
        'note': 'No answer',
        'createdAt': '2026-12-06T09:30:00.000Z',
      },
    ],
  },
];

/// 29 more NORMAL parcels so the list has more than one page of 25.
List<Map<String, Object?>> _generated() => [
  for (var i = 4; i <= 32; i++)
    {
      'parcelId': '00000000-0000-4000-8000-${i.toString().padLeft(12, '0')}',
      'createdAt': '2026-12-03T${(i % 24).toString().padLeft(2, '0')}:00:00Z',
      'kind': 'DELIVERY',
      'trackingNumber': '${1000000000 + i}',
      'status': ['ASSIGNED', 'OUT_FOR_DELIVERY', 'FAILED_DELIVERY'][i % 3],
      'priority': 'NORMAL',
      'recipientName': 'Sample recipient $i',
      'recipientPhone': '+97059${(9100000 + i).toString()}',
      'secondaryPhone': null,
      'destination': 'Nablus, Rafidia Street, building $i',
      'destinationLocality': 'Nablus',
      'destinationArea': 'Rafidia',
      'destinationLandmark': null,
      'latitude': null,
      'longitude': null,
      'amountToCollect': i % 4 == 0 ? '0.00' : '${40 + i}.00',
      'currency': 'ILS',
      'attemptCount': 0,
      'scheduledAt': null,
      'revision': 1,
      'pieces': 1,
      'weight': null,
      'description': 'Sample goods',
      'instructions': null,
      'customerNotes': null,
      'merchantName': 'Sample store',
      'attempts': <Map<String, Object?>>[],
    },
];

const _rank = {'URGENT': 0, 'HIGH': 1, 'NORMAL': 2};

/// The sample parcels in the server's OD-136 order: priority rank, then
/// `createdAt` ascending, then `parcelId`. Emulates the backend only.
List<Map<String, Object?>> mockParcelsInServerOrder() {
  int rank(Map<String, Object?> parcel) => _rank[parcel['priority']] ?? 3;
  String text(Map<String, Object?> parcel, String key) => switch (parcel[key]) {
    final String value => value,
    _ => '',
  };
  int compare(Map<String, Object?> a, Map<String, Object?> b) {
    final byRank = rank(a) - rank(b);
    if (byRank != 0) return byRank;
    final byAge = DateTime.parse(text(a, 'createdAt'))
        .compareTo(DateTime.parse(text(b, 'createdAt')));
    if (byAge != 0) return byAge;
    return text(a, 'parcelId').compareTo(text(b, 'parcelId'));
  }

  return [..._handwritten, ..._generated()]..sort(compare);
}

/// The §3.2 Task the server lists for [parcel].
Map<String, Object?> mockTaskOf(Map<String, Object?> parcel) => {
  for (final key in _taskKeys) key: parcel[key],
};

/// The §3.2 ParcelDetail the server returns for [parcel] (no `createdAt`).
Map<String, Object?> mockDetailOf(Map<String, Object?> parcel) => {
  for (final entry in parcel.entries)
    if (entry.key != 'createdAt') entry.key: entry.value,
};
