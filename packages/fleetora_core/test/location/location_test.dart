import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

const labels = PinPickerLabels(
  choose: 'Choose pin',
  remove: 'Remove pin',
  help: 'Tap the map',
  latitude: 'Latitude',
  longitude: 'Longitude',
  invalid: 'Invalid coordinates',
  back: 'Back',
  confirm: 'Confirm pin',
);

void main() {
  test('GeoPin rejects out-of-range and non-finite coordinates', () {
    expect(GeoPin(31.9, 35.2).latitude, 31.9);
    for (final (lat, lng) in [
      (91.0, 0.0),
      (0.0, 181.0),
      (double.nan, 0.0),
      (0.0, double.infinity),
    ]) {
      expect(() => GeoPin(lat, lng), throwsFormatException);
    }
  });

  testWidgets('PinField shows LTR coordinates and injected labels', (
    tester,
  ) async {
    GeoPin? changed = GeoPin(1, 1);
    await tester.pumpWidget(
      MaterialApp(
        home: Directionality(
          textDirection: TextDirection.rtl,
          child: Scaffold(
            body: PinField(
              value: GeoPin(31.9, 35.2),
              labels: labels,
              mapStyleUrl: 'https://tiles.example.invalid/style',
              onChanged: (pin) => changed = pin,
            ),
          ),
        ),
      ),
    );
    final coordinates = tester.widget<Text>(find.text('31.900000, 35.200000'));
    expect(coordinates.textDirection, TextDirection.ltr);
    expect(find.text('Choose pin'), findsOneWidget);
    await tester.tap(find.text('Remove pin'));
    expect(changed, isNull);
  });
}
