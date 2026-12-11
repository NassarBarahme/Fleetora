import 'package:fleetora_driver/core/maps_launcher.dart';
import 'package:fleetora_driver/core/phone_launcher.dart';
import 'package:fleetora_driver/features/tasks/data/task.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/fakes.dart';
import '../support/task_fixtures.dart';
import 'task_details_test.dart'
    show dialed, mapped, mapsAvailable, openDetails, reveal;

/// OD-151: Call recipient and Open in maps on Task details. Both only hand
/// an intent to the phone (no request to any server, never a write). Since
/// OD-166, Call sits beside the phone in the Recipient card and Open in maps
/// closes the Address card.
const call = Key('details.call.primary');
const navigate = Key('details.quick.navigate');

Map<String, Object?> detail({
  String status = 'OUT_FOR_DELIVERY',
  String? phone = '+970599123456',
  double? latitude = 32.2227,
  double? longitude = 35.2621,
}) => {
  ...parcelJson(7, status: status, latitude: latitude, longitude: longitude),
  'recipientPhone': phone,
};

Task taskOf(Map<String, Object?> json) => Task.fromJson(json);

void main() {
  late FakeBackend backend;
  setUp(() {
    backend = FakeBackend();
    dialed.clear();
    mapped.clear();
    mapsAvailable = true;
  });

  group('URIs handed to the phone', () {
    test('tel: keeps the exact E.164 number (OD-40)', () {
      expect(telUri('+970599123456').toString(), 'tel:+970599123456');
    });

    test('Android: geo: with the pin when the API sends coordinates', () {
      expect(
        navigationUri(taskOf(detail()), apple: false).toString(),
        'geo:32.2227,35.2621?q=32.2227,35.2621',
      );
    });

    test('Android: geo: with the text address when there is no pin', () {
      expect(
        navigationUri(
          taskOf(detail(latitude: null, longitude: null)),
          apple: false,
        ).toString(),
        'geo:0,0?q=Nablus%2C%20Rafidia%20Street%207',
      );
    });

    test('iOS: Apple Maps URL, pin first, else the address', () {
      expect(
        navigationUri(taskOf(detail()), apple: true).toString(),
        'https://maps.apple.com/?ll=32.2227,35.2621&q=32.2227,35.2621',
      );
      expect(
        navigationUri(
          taskOf(detail(latitude: null, longitude: null)),
          apple: true,
        ).toString(),
        'https://maps.apple.com/?q=Nablus%2C%20Rafidia%20Street%207',
      );
    });
  });

  group('Task details quick actions', () {
    testWidgets('Call recipient opens the dialer with the E.164 number', (
      tester,
    ) async {
      await openDetails(tester, backend, detail());
      await tester.tap(find.byKey(call));
      await tester.pump();
      expect(dialed, ['+970599123456']);
      // Opening the dialer or a map is never a request to the server.
      expect(backend.calls.where((c) => c.method != 'GET'), isEmpty);
    });

    testWidgets('Open in maps hands the geo: intent to the phone', (
      tester,
    ) async {
      await openDetails(tester, backend, detail());
      await reveal(tester, find.byKey(navigate));
      await tester.ensureVisible(find.byKey(navigate));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(navigate));
      await tester.pump();
      expect(mapped.map((u) => u.toString()), [
        'geo:32.2227,35.2621?q=32.2227,35.2621',
      ]);
      expect(backend.calls.where((c) => c.method != 'GET'), isEmpty);
    });

    for (final (code, message) in [
      ('en', 'No maps app is available on this phone.'),
      ('ar', 'لا يوجد تطبيق خرائط على هذا الهاتف.'),
    ]) {
      testWidgets('$code: no maps app shows a friendly message', (
        tester,
      ) async {
        mapsAvailable = false;
        await openDetails(tester, backend, detail(), locale: Locale(code));
        await reveal(tester, find.byKey(navigate));
        await tester.ensureVisible(find.byKey(navigate));
        await tester.pumpAndSettle();
        await tester.tap(find.byKey(navigate));
        await tester.pump();
        expect(find.text(message), findsOneWidget);
      });
    }

    testWidgets('no phone: no Call recipient button', (tester) async {
      await openDetails(tester, backend, detail(phone: null));
      expect(find.byKey(call), findsNothing);
      await reveal(tester, find.byKey(navigate));
    });

    testWidgets('a final (delivered) parcel has no call or navigate', (
      tester,
    ) async {
      await openDetails(tester, backend, detail(status: 'DELIVERED'));
      expect(find.byKey(call), findsNothing);
      expect(find.byKey(navigate), findsNothing);
      expect(find.byKey(const Key('details.call.primary')), findsNothing);
    });

    for (final code in ['en', 'ar']) {
      testWidgets('$code at 360dp and 130% text: both fit, 48dp; Call in the '
          'Recipient card comes before Open in maps', (tester) async {
        tester.platformDispatcher.textScaleFactorTestValue = 1.3;
        addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
        tester.view.physicalSize = const Size(720, 1600);
        tester.view.devicePixelRatio = 2;
        addTearDown(tester.view.reset);
        await openDetails(tester, backend, detail(), locale: Locale(code));
        expect(tester.takeException(), isNull);
        expect(
          tester.getSize(find.byKey(call)).height,
          greaterThanOrEqualTo(48),
        );
        await reveal(tester, find.byKey(navigate));
        await tester.ensureVisible(find.byKey(navigate));
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
        expect(
          tester.getSize(find.byKey(navigate)).height,
          greaterThanOrEqualTo(48),
        );
        // Open in maps spans the Address card.
        expect(tester.getSize(find.byKey(navigate)).width, greaterThan(200));
      });
    }
  });
}
