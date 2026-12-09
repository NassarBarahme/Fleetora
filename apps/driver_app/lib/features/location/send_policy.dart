import 'dart:math' as math;

import 'location_api.dart';

/// When to send a point (DRIVER_API_V1 §3.4, BR-129 adaptive tracking, OD-142):
/// every [movingInterval] while moving, every [stationaryInterval] when
/// stationary, never faster than the server minimum, only the newest fix and
/// only while it is fresh. Old points are dropped, never queued or replayed.
class SendPolicy {
  const SendPolicy();

  static const movingInterval = Duration(seconds: 10);
  static const stationaryInterval = Duration(seconds: 30);

  /// The server refuses points closer than 2 s (429).
  static const serverMinimum = Duration(seconds: 2);

  /// A fix older than this is dropped (e.g. a cached fix on resume).
  static const maxFixAge = Duration(seconds: 10);

  /// Moving: reported speed of at least 1 m/s, or at least 25 m from the
  /// last sent point.
  static const movingSpeed = 1.0;
  static const movingDistanceMetres = 25.0;

  bool isMoving(LocationFix fix, LocationFix? lastSent) {
    final speed = fix.speed;
    if (speed != null && speed >= movingSpeed) return true;
    if (lastSent == null) return false;
    return distanceMetres(lastSent, fix) >= movingDistanceMetres;
  }

  Duration intervalFor(LocationFix fix, LocationFix? lastSent) =>
      isMoving(fix, lastSent) ? movingInterval : stationaryInterval;

  /// The fix to send at [now], or null. [blockedUntil] is a 429 Retry-After.
  LocationFix? due({
    required DateTime now,
    required LocationFix? latest,
    required LocationFix? lastSent,
    required DateTime? lastSentAt,
    DateTime? blockedUntil,
  }) {
    if (latest == null) return null;
    if (blockedUntil != null && now.isBefore(blockedUntil)) return null;
    if (now.difference(latest.capturedAt) > maxFixAge) return null;
    if (lastSent != null && !latest.capturedAt.isAfter(lastSent.capturedAt)) {
      return null;
    }
    if (lastSentAt == null) return latest;
    final since = now.difference(lastSentAt);
    if (since < serverMinimum) return null;
    return since >= intervalFor(latest, lastSent) ? latest : null;
  }

  /// Sequence for a point captured at [now] in a session that started at
  /// [startedAt]: whole seconds since the start (points are at least 2 s
  /// apart), and always above [previous]. The same formula after a restart
  /// continues above the numbers sent before it, without storing them.
  int sequenceFor(DateTime now, DateTime startedAt, int previous) {
    final elapsed = now.difference(startedAt).inSeconds + 1;
    return math.max(previous + 1, math.max(elapsed, 1));
  }
}

/// Great-circle distance in metres.
double distanceMetres(LocationFix a, LocationFix b) {
  const r = 6371000.0;
  double rad(double degrees) => degrees * math.pi / 180;
  final dLat = rad(b.latitude - a.latitude);
  final dLon = rad(b.longitude - a.longitude);
  final h =
      math.pow(math.sin(dLat / 2), 2) +
      math.cos(rad(a.latitude)) *
          math.cos(rad(b.latitude)) *
          math.pow(math.sin(dLon / 2), 2);
  return 2 * r * math.asin(math.min(1, math.sqrt(h)));
}
