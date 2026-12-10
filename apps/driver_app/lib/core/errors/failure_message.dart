import 'package:fleetora_core/fleetora_core.dart';

/// Copy key for a failure: the machine code first (DRIVER_API_V1 §5), then the
/// failure kind. The server's `message` is never shown.
String failureMessageKey(ApiFailure failure) {
  final byCode = switch (failure.code) {
    'INVALID_CREDENTIALS' => 'error_invalidCredentials',
    'DRIVER_OFFBOARDED' => 'error_driverOffboarded',
    'DRIVER_SUSPENDED' => 'error_driverSuspended',
    'DRIVER_REQUIRED' || 'DRIVER_ENDPOINT_ONLY' => 'error_driverOnly',
    // OD-98 / OD-91: drivers get the generic company message, no details.
    'SUBSCRIPTION_READ_ONLY' ||
    'PLAN_LIMIT_REACHED' => 'error_companyUnavailable',
    'PARCEL_NOT_FOUND' => 'error_parcelNotFound',
    'REVISION_CONFLICT' => 'error_revisionConflict',
    'INVALID_TRANSITION' => 'error_invalidTransition',
    'COD_REQUIRED' => 'error_codNotEnabled',
    'AMOUNT_MISMATCH' => 'action_amountChanged',
    'COLLECTION_EXISTS' => 'action_collectionExists',
    'IDEMPOTENCY_KEY_REUSED' => 'action_requestReused',
    _ => null,
  };
  if (byCode != null) return byCode;
  return switch (failure.kind) {
    FailureKind.network => 'error_network',
    FailureKind.unauthorized => 'sessionEnded',
    FailureKind.forbidden => 'error_forbidden',
    FailureKind.notFound => 'error_notFound',
    FailureKind.conflict => 'error_conflict',
    FailureKind.validation => 'error_validation',
    FailureKind.rateLimited =>
      failure.retryAfterSeconds == null
          ? 'error_rateLimitedLater'
          : 'error_rateLimited',
    FailureKind.server || FailureKind.invalidResponse => 'error_server',
    FailureKind.sessionChanged => 'error_sessionChanged',
  };
}

/// Sign-in specifics: a 400 without a code is an invalid phone, and any 401
/// is a refused sign-in (never "session ended").
String signInFailureKey(ApiFailure failure) {
  if (failure.code == null) {
    if (failure.kind == FailureKind.validation) return 'error_invalidPhone';
    if (failure.kind == FailureKind.unauthorized) {
      return 'error_invalidCredentials';
    }
  }
  return failureMessageKey(failure);
}

/// Localized text for [failure]; [secondsLeft] overrides the 429 Retry-After.
String failureMessage(
  ApiFailure failure,
  String Function(String key) tr, {
  String Function(ApiFailure failure) keyOf = failureMessageKey,
  int? secondsLeft,
}) {
  final key = keyOf(failure);
  final seconds = secondsLeft ?? failure.retryAfterSeconds;
  final text = tr(key);
  return key == 'error_rateLimited' && seconds != null
      ? text.replaceAll('SECONDS', '$seconds')
      : text;
}
