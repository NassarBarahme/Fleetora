import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:geolocator/geolocator.dart';
import 'package:permission_handler/permission_handler.dart' as handler;

import 'location_api.dart';

/// The outcome of asking for what sharing needs.
enum LocationAccess {
  granted,

  /// Location services (GPS) are off on the device.
  serviceDisabled,

  /// The driver refused; asking again is possible.
  denied,

  /// Refused permanently; only the system settings can change it.
  deniedForever,
}

/// Copy shown in the Android foreground-service notification while sharing.
class SharingNotificationText {
  const SharingNotificationText({required this.title, required this.body});
  final String title;
  final String body;
}

/// The device's location, behind an interface so tests use a fake.
abstract interface class LocationSource {
  /// Location while the app is in use (never background location), and on
  /// Android 13+ the notification permission for the sharing notification.
  Future<LocationAccess> ensureAccess();

  /// Whether the sharing notification can be shown (Android 13+ may refuse).
  Future<bool> notificationsAllowed();

  /// Positions until the subscription is cancelled. On Android this runs a
  /// foreground service with a persistent notification.
  Stream<LocationFix> fixes(SharingNotificationText notification);

  /// The app's settings page, or the device location settings when
  /// [locationServices] (GPS switched off).
  Future<void> openSettings({bool locationServices = false});
}

/// Battery-sane Android settings (OD-142): GPS via the platform
/// LocationManager (no Google network-location service, so no data leaves
/// the device besides the telemetry body), a fix about every 5 s, and the
/// foreground-service notification that keeps sharing visible and alive.
AndroidSettings androidSharingSettings(SharingNotificationText text) =>
    AndroidSettings(
      accuracy: LocationAccuracy.high,
      distanceFilter: 0,
      forceLocationManager: true,
      intervalDuration: const Duration(seconds: 5),
      foregroundNotificationConfig: ForegroundNotificationConfig(
        notificationTitle: text.title,
        notificationText: text.body,
        notificationChannelName: text.title,
        setOngoing: true,
        enableWakeLock: false,
        enableWifiLock: false,
      ),
    );

class GeolocatorLocationSource implements LocationSource {
  const GeolocatorLocationSource();

  bool get _android => defaultTargetPlatform == TargetPlatform.android;

  @override
  Future<LocationAccess> ensureAccess() async {
    if (!await Geolocator.isLocationServiceEnabled()) {
      return LocationAccess.serviceDisabled;
    }
    var permission = await Geolocator.checkPermission();
    if (permission == LocationPermission.denied) {
      permission = await Geolocator.requestPermission();
    }
    switch (permission) {
      case LocationPermission.deniedForever:
        return LocationAccess.deniedForever;
      case LocationPermission.denied || LocationPermission.unableToDetermine:
        return LocationAccess.denied;
      case LocationPermission.whileInUse || LocationPermission.always:
        break;
    }
    // Android 13+: the foreground-service notification needs this; a refusal
    // still allows sharing (Android lists the service in its task manager).
    if (_android) await handler.Permission.notification.request();
    return LocationAccess.granted;
  }

  @override
  Future<bool> notificationsAllowed() async =>
      !_android || await handler.Permission.notification.isGranted;

  @override
  Stream<LocationFix> fixes(SharingNotificationText notification) =>
      Geolocator.getPositionStream(
        locationSettings: _android
            ? androidSharingSettings(notification)
            : const LocationSettings(accuracy: LocationAccuracy.high),
      ).map(
        (position) => LocationFix(
          latitude: position.latitude,
          longitude: position.longitude,
          capturedAt: position.timestamp.toUtc(),
          accuracy: position.accuracy,
          speed: position.speed < 0 ? null : position.speed,
          heading: position.heading < 0 ? null : position.heading,
        ),
      );

  @override
  Future<void> openSettings({bool locationServices = false}) async {
    if (locationServices) {
      await Geolocator.openLocationSettings();
    } else {
      await Geolocator.openAppSettings();
    }
  }
}

final locationSourceProvider = Provider<LocationSource>(
  (ref) => const GeolocatorLocationSource(),
);
