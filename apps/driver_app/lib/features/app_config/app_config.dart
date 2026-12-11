import 'dart:async';

import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/app_info/app_version.dart';
import '../../core/clock.dart';
import '../../core/session/driver_session.dart';
import '../tasks/data/tasks_repository.dart';
import 'semver.dart';

/// `GET /driver/app-config` (DRIVER_API_V1 §9.4, OD-172, OD-177).
const appConfigPath = '/driver/app-config';

/// Read at most once per this interval: after sign-in and on resume.
const appConfigMaxAge = Duration(minutes: 5);

/// A config read that takes longer is abandoned: the driver is never blocked.
const appConfigTimeout = Duration(seconds: 10);

/// Versions for one platform. [storeUrl] is the hook for a future store
/// link (DRIVER_BACKLOG 30): read only when the server sends an `https` URL
/// in `storeUrl`; the server sends none today.
class PlatformVersions {
  const PlatformVersions({
    this.minSupportedVersion,
    this.latestVersion,
    this.storeUrl,
  });

  factory PlatformVersions.fromJson(Object? value) {
    if (value is! Map<String, Object?>) {
      throw const ApiFailure(FailureKind.invalidResponse);
    }
    String? text(String key) {
      final v = value[key];
      if (v == null) return null;
      if (v is! String) throw const ApiFailure(FailureKind.invalidResponse);
      return v.trim().isEmpty ? null : v.trim();
    }

    final store = Uri.tryParse(text('storeUrl') ?? '');
    return PlatformVersions(
      minSupportedVersion: text('minSupportedVersion'),
      latestVersion: text('latestVersion'),
      storeUrl:
          store != null && store.scheme == 'https' && store.host.isNotEmpty
          ? store
          : null,
    );
  }

  final String? minSupportedVersion;
  final String? latestVersion;
  final Uri? storeUrl;
}

/// The server's app configuration, kept in memory only.
class DriverAppConfig {
  const DriverAppConfig({
    required this.android,
    required this.ios,
    required this.codDeliveryEnabled,
    this.requireCustodyBeforeStart,
  });

  factory DriverAppConfig.fromJson(Map<String, Object?> json) {
    final flags = json['flags'];
    final cod = flags is Map<String, Object?>
        ? flags['codDeliveryEnabled']
        : null;
    if (cod is! bool) throw const ApiFailure(FailureKind.invalidResponse);
    // OD-232 (additive): a server before it sends nothing, which is unknown.
    final custody = flags is Map<String, Object?>
        ? flags['requireCustodyBeforeStart']
        : null;
    return DriverAppConfig(
      android: PlatformVersions.fromJson(json['android']),
      ios: PlatformVersions.fromJson(json['ios']),
      codDeliveryEnabled: cod,
      requireCustodyBeforeStart: custody is bool ? custody : null,
    );
  }

  final PlatformVersions android;
  final PlatformVersions ios;
  final bool codDeliveryEnabled;

  /// The company's switch (DRIVER_API_V1 §10.5); null when not sent.
  final bool? requireCustodyBeforeStart;

  /// Null on platforms the driver app does not ship for.
  PlatformVersions? of(TargetPlatform platform) => switch (platform) {
    TargetPlatform.android => android,
    TargetPlatform.iOS => ios,
    _ => null,
  };
}

/// The latest config for the signed-in driver, or null while unknown (not
/// read yet, failed, timed out, sample data). Unknown never blocks and
/// never disables anything (OD-177: fail open).
final driverAppConfigProvider =
    NotifierProvider<DriverAppConfigController, DriverAppConfig?>(
      DriverAppConfigController.new,
    );

class DriverAppConfigController extends Notifier<DriverAppConfig?> {
  String? _driverId;
  DateTime? _attemptedAt;
  Future<void>? _inFlight;

  @override
  DriverAppConfig? build() {
    // Another driver (or a sign-out) starts from unknown: nothing carries
    // over. Listened, not watched, so a read in flight is never reset.
    ref.listen(sessionProvider.select((session) => session.asData?.value?.id), (
      _,
      driverId,
    ) {
      if (driverId == _driverId) return;
      _driverId = driverId;
      _attemptedAt = null;
      state = null;
    });
    return null;
  }

  /// Reads the config when none was tried for this driver in the last
  /// [appConfigMaxAge]. Any failure or a timeout keeps the last known value
  /// (null at first): the driver is never blocked by the config itself.
  Future<void> refreshIfDue() {
    final driverId = ref.read(
      sessionProvider.select((session) => session.asData?.value?.id),
    );
    if (driverId == null || ref.read(tasksSourceProvider) != TasksSource.api) {
      return Future.value();
    }
    if (driverId != _driverId) {
      _driverId = driverId;
      _attemptedAt = null;
      state = null;
    }
    final now = ref.read(clockProvider)();
    final last = _attemptedAt;
    if (_inFlight != null ||
        (last != null && now.difference(last) < appConfigMaxAge)) {
      return _inFlight ?? Future.value();
    }
    _attemptedAt = now;
    return _inFlight = _read(driverId).whenComplete(() => _inFlight = null);
  }

  Future<void> _read(String driverId) async {
    try {
      final body = await ref
          .read(clientProvider)
          .request(appConfigPath)
          .timeout(appConfigTimeout);
      final config = DriverAppConfig.fromJson(objectJson(body));
      if (ref.mounted && _driverId == driverId) state = config;
    } on Object {
      // Fail open: keep what is known; the next resume tries again.
    }
  }
}

/// OD-160 / OD-172: false only when the server says COD delivery is off;
/// null while the config is unknown (behavior stays as before).
final codDeliveryFlagProvider = Provider<bool?>(
  (ref) => ref.watch(driverAppConfigProvider)?.codDeliveryEnabled,
);

/// OD-233: true only when the server says the company requires a confirmed
/// receipt before start-delivery; null while unknown (behavior as before).
final requireCustodyFlagProvider = Provider<bool?>(
  (ref) => ref.watch(driverAppConfigProvider)?.requireCustodyBeforeStart,
);

/// Why the app must be updated before use (OD-177).
class UpdateRequirement {
  const UpdateRequirement({
    required this.installed,
    required this.required,
    this.storeUrl,
  });
  final String installed;
  final String required;
  final Uri? storeUrl;
}

/// Non-null only when the config is known, the installed version is known
/// and both are valid semantic versions with the installed one lower than
/// the platform's minimum. Every other case lets the driver in.
final updateRequirementProvider = Provider<UpdateRequirement?>((ref) {
  final config = ref.watch(driverAppConfigProvider);
  final installed = ref.watch(installedVersionProvider).value?.name;
  final platform = config?.of(defaultTargetPlatform);
  final minimum = platform?.minSupportedVersion;
  if (installed == null || minimum == null) return null;
  if (!isBelowMinimum(installed, minimum)) return null;
  return UpdateRequirement(
    installed: installed,
    required: minimum,
    storeUrl: platform?.storeUrl,
  );
});
