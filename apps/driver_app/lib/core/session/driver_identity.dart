import 'package:fleetora_core/fleetora_core.dart';

/// The signed-in driver, from `GET /driver/auth/me` (DRIVER_API_V1 §3.1).
///
/// Parsed strictly: anything that is not a driver identity is an invalid
/// response, never a partially trusted one.
class DriverIdentity {
  const DriverIdentity({
    required this.id,
    required this.workerId,
    required this.companyId,
    required this.phone,
    required this.name,
    required this.suspended,
    required this.offboarded,
  });

  factory DriverIdentity.fromJson(Map<String, Object?> json) {
    String text(String key) {
      final value = json[key];
      if (value is String && value.isNotEmpty) return value;
      throw const ApiFailure(FailureKind.invalidResponse);
    }

    bool flag(String key) {
      final value = json[key];
      if (value is bool) return value;
      throw const ApiFailure(FailureKind.invalidResponse);
    }

    if (json['role'] != 'DRIVER') {
      throw const ApiFailure(FailureKind.invalidResponse);
    }
    return DriverIdentity(
      id: text('id'),
      workerId: text('workerId'),
      companyId: text('companyId'),
      phone: text('phone'),
      name: text('name'),
      suspended: flag('suspended'),
      offboarded: flag('offboarded'),
    );
  }

  final String id;
  final String workerId;
  final String companyId;

  /// E.164; display with [formatPhoneDisplay] in LTR (OD-40).
  final String phone;
  final String name;

  /// BR-118 / OD-118: login kept, reads allowed, actions refused.
  final bool suspended;

  /// BR-117 / OD-118: the driver API is fully denied.
  final bool offboarded;
}
