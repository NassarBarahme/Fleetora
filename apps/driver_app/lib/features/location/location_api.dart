import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/session/driver_session.dart';

/// One position from the device. Only the fields of the DRIVER_API_V1 §3.4
/// telemetry body are kept; nothing else about the device is read or sent.
class LocationFix {
  const LocationFix({
    required this.latitude,
    required this.longitude,
    required this.capturedAt,
    this.accuracy,
    this.speed,
    this.heading,
  });
  final double latitude;
  final double longitude;
  final DateTime capturedAt;

  /// Metres; metres per second; degrees [0, 360). Null when unknown.
  final double? accuracy;
  final double? speed;
  final double? heading;
}

/// `GET /driver/location/sharing` (OD-138).
class ServerSharingState {
  const ServerSharingState({
    required this.sharing,
    required this.revision,
    this.sessionId,
    this.startedAt,
  });

  factory ServerSharingState.fromJson(Map<String, Object?> json) {
    Never invalid() => throw const ApiFailure(FailureKind.invalidResponse);
    final sharing = json['sharing'];
    final revision = json['revision'];
    if (sharing is! bool || revision is! int || revision < 0) invalid();
    if (!sharing) return ServerSharingState(sharing: false, revision: revision);
    final sessionId = json['sessionId'];
    final startedAt = json['startedAt'];
    final started = startedAt is String ? DateTime.tryParse(startedAt) : null;
    if (sessionId is! String || sessionId.isEmpty || started == null) invalid();
    return ServerSharingState(
      sharing: true,
      revision: revision,
      sessionId: sessionId,
      startedAt: started.toUtc(),
    );
  }

  final bool sharing;
  final int revision;
  final String? sessionId;
  final DateTime? startedAt;
}

/// DRIVER_API_V1 §3.4 location endpoints.
abstract interface class LocationSharingApi {
  Future<ServerSharingState> state();

  /// Returns the new session id. [expectedRevision] is the last known revision.
  Future<String> start({required int expectedRevision});
  Future<void> stop(String sessionId);
  Future<void> send(String sessionId, int sequence, LocationFix fix);
}

/// `capturedAt` as the server requires: UTC ISO-8601 with milliseconds and Z.
String telemetryTimestamp(DateTime instant) {
  final utc = instant.toUtc();
  String two(int v) => v.toString().padLeft(2, '0');
  final ms = utc.millisecond.toString().padLeft(3, '0');
  return '${utc.year.toString().padLeft(4, '0')}-${two(utc.month)}-${two(utc.day)}'
      'T${two(utc.hour)}:${two(utc.minute)}:${two(utc.second)}.${ms}Z';
}

/// The exact telemetry body: nothing but these keys leaves the device.
Map<String, Object?> telemetryBody(
  String sessionId,
  int sequence,
  LocationFix fix,
) {
  final heading = fix.heading;
  final speed = fix.speed;
  final accuracy = fix.accuracy;
  return {
    'sessionId': sessionId,
    'sequence': sequence,
    'latitude': fix.latitude,
    'longitude': fix.longitude,
    'capturedAt': telemetryTimestamp(fix.capturedAt),
    // Out-of-range optional readings are omitted rather than refused (§3.4).
    if (accuracy != null && accuracy >= 0 && accuracy <= 10000)
      'accuracy': accuracy,
    if (speed != null && speed >= 0 && speed <= 100) 'speed': speed,
    if (heading != null && heading >= 0 && heading < 360) 'heading': heading,
  };
}

class ApiLocationSharingApi implements LocationSharingApi {
  ApiLocationSharingApi(this._client);
  final ApiClient _client;
  static const _sharing = '/driver/location/sharing';

  @override
  Future<ServerSharingState> state() async =>
      ServerSharingState.fromJson(objectJson(await _client.request(_sharing)));

  @override
  Future<String> start({required int expectedRevision}) async {
    final data = objectJson(
      await _client.request(
        _sharing,
        method: 'POST',
        data: {'consent': true, 'expectedRevision': expectedRevision},
      ),
    );
    final sessionId = data['sessionId'];
    if (sessionId is! String || sessionId.isEmpty) {
      throw const ApiFailure(FailureKind.invalidResponse);
    }
    return sessionId;
  }

  @override
  Future<void> stop(String sessionId) async => _client.request(
    '$_sharing/${Uri.encodeComponent(sessionId)}',
    method: 'DELETE',
  );

  @override
  Future<void> send(String sessionId, int sequence, LocationFix fix) async =>
      _client.request(
        '/driver/location',
        method: 'POST',
        data: telemetryBody(sessionId, sequence, fix),
      );
}

final locationSharingApiProvider = Provider<LocationSharingApi>(
  (ref) => ApiLocationSharingApi(ref.watch(clientProvider)),
);
