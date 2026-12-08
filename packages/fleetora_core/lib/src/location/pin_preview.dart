import 'package:flutter/material.dart';
import 'package:maplibre/maplibre.dart';

import 'geo_pin.dart';

/// The map marker shared by the pin picker and the read-only preview.
class PinMarker extends StatelessWidget {
  const PinMarker({super.key});

  @override
  Widget build(BuildContext context) => Icon(
    Icons.location_on_outlined,
    size: 40,
    color: Theme.of(context).colorScheme.primary,
  );
}

/// Read-only MapLibre map with one pin (DESIGN_SYSTEM_MOBILE.md §8.2).
///
/// Without a pin it falls back to the OD-23 framing: Palestine, about
/// 31.9N / 35.2E. Gestures are off so the preview never fights the page
/// scroll. The style comes from the app (`AppConfig.mapStyleUrl`).
class PinPreview extends StatelessWidget {
  const PinPreview({
    super.key,
    required this.pin,
    required this.mapStyleUrl,
    required this.semanticLabel,
    this.height = 200,
  });
  final GeoPin? pin;
  final String mapStyleUrl;
  final String semanticLabel;
  final double height;

  static const defaultCenter = Geographic(lon: 35.2, lat: 31.9);
  static const pinZoom = 15.0;
  static const defaultZoom = 7.5;

  static MapOptions optionsFor(GeoPin? pin, String mapStyleUrl) => MapOptions(
    initStyle: mapStyleUrl,
    initZoom: pin == null ? defaultZoom : pinZoom,
    initCenter: pin == null
        ? defaultCenter
        : Geographic(lon: pin.longitude, lat: pin.latitude),
    gestures: const MapGestures.none(),
  );

  @override
  Widget build(BuildContext context) {
    final pin = this.pin;
    return Semantics(
      container: true,
      image: true,
      label: semanticLabel,
      child: ClipRRect(
        borderRadius: BorderRadius.circular(10),
        child: SizedBox(
          height: height,
          child: MapLibreMap(
            options: optionsFor(pin, mapStyleUrl),
            children: [
              const SourceAttribution(),
              if (pin != null)
                WidgetLayer(
                  markers: [
                    Marker(
                      point: Geographic(lon: pin.longitude, lat: pin.latitude),
                      size: const Size(40, 40),
                      alignment: Alignment.bottomCenter,
                      child: const PinMarker(),
                    ),
                  ],
                ),
            ],
          ),
        ),
      ),
    );
  }
}
