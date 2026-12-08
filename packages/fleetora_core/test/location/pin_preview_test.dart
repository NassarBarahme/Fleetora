import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/widget_harness.dart';

void main() {
  test(
    'a pin centers the read-only map on itself, close up, with no gestures',
    () {
      final options = PinPreview.optionsFor(
        GeoPin(32.2227, 35.2621),
        'https://tiles.example.invalid/style',
      );
      expect(options.initCenter?.lat, 32.2227);
      expect(options.initCenter?.lon, 35.2621);
      expect(options.initZoom, PinPreview.pinZoom);
      expect(options.initStyle, 'https://tiles.example.invalid/style');
      expect(options.gestures.pan, isFalse);
      expect(options.gestures.zoom, isFalse);
      expect(options.gestures.rotate, isFalse);
    },
  );

  test(
    'OD-23: without a pin the map falls back to Palestine, ~31.9N / 35.2E',
    () {
      final options = PinPreview.optionsFor(
        null,
        'https://tiles.example.invalid/style',
      );
      expect(options.initCenter?.lat, PinPreview.defaultCenter.lat);
      expect(options.initCenter?.lon, PinPreview.defaultCenter.lon);
      expect(PinPreview.defaultCenter.lat, closeTo(31.9, 0.05));
      expect(PinPreview.defaultCenter.lon, closeTo(35.2, 0.05));
      expect(options.initZoom, lessThan(PinPreview.pinZoom));
    },
  );

  for (final direction in [TextDirection.ltr, TextDirection.rtl]) {
    testWidgets(
      'PinMarker is the outlined pin in the primary color ($direction)',
      (tester) async {
        await pumpInApp(tester, const PinMarker(), direction: direction);
        final icon = tester.widget<Icon>(find.byType(Icon));
        expect(icon.icon, Icons.location_on_outlined);
        expect(icon.color, FleetoraColors.amber);
        expect(icon.size, 40);
      },
    );
  }
}
