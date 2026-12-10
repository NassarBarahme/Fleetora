import 'package:fleetora_core/fleetora_core.dart';
import 'package:fleetora_driver/core/errors/failure_message.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  String key(ApiFailure failure) => failureMessageKey(failure);

  test('maps every DRIVER_API_V1 §5 machine code to its own copy', () {
    const expected = {
      'INVALID_CREDENTIALS': 'error_invalidCredentials',
      'DRIVER_OFFBOARDED': 'error_driverOffboarded',
      'DRIVER_SUSPENDED': 'error_driverSuspended',
      'DRIVER_REQUIRED': 'error_driverOnly',
      'DRIVER_ENDPOINT_ONLY': 'error_driverOnly',
      'SUBSCRIPTION_READ_ONLY': 'error_companyUnavailable',
      'PLAN_LIMIT_REACHED': 'error_companyUnavailable',
      'PARCEL_NOT_FOUND': 'error_parcelNotFound',
      'REVISION_CONFLICT': 'error_revisionConflict',
      'INVALID_TRANSITION': 'error_invalidTransition',
      // OD-160: with the full body this means COD delivery is off for the company.
      'COD_REQUIRED': 'error_codNotEnabled',
      'AMOUNT_MISMATCH': 'action_amountChanged',
      'COLLECTION_EXISTS': 'action_collectionExists',
      'IDEMPOTENCY_KEY_REUSED': 'action_requestReused',
    };
    expected.forEach((code, copy) {
      expect(
        key(ApiFailure(FailureKind.conflict, code: code)),
        copy,
        reason: code,
      );
    });
  });

  test('falls back to the failure kind when the code is absent or unknown', () {
    const expected = {
      FailureKind.network: 'error_network',
      FailureKind.unauthorized: 'sessionEnded',
      FailureKind.forbidden: 'error_forbidden',
      FailureKind.notFound: 'error_notFound',
      FailureKind.conflict: 'error_conflict',
      FailureKind.validation: 'error_validation',
      FailureKind.rateLimited: 'error_rateLimitedLater',
      FailureKind.server: 'error_server',
      FailureKind.invalidResponse: 'error_server',
      FailureKind.sessionChanged: 'error_sessionChanged',
    };
    expected.forEach((kind, copy) {
      expect(key(ApiFailure(kind)), copy, reason: kind.name);
      expect(
        key(ApiFailure(kind, code: 'SOMETHING_NEW')),
        copy,
        reason: kind.name,
      );
    });
  });

  test('429 shows the Retry-After seconds when known', () {
    String tr(String key) => '<$key:SECONDS>';
    expect(
      failureMessage(
        const ApiFailure(
          FailureKind.rateLimited,
          code: 'RATE_LIMITED',
          retryAfterSeconds: 90,
        ),
        tr,
      ),
      '<error_rateLimited:90>',
    );
    expect(
      failureMessage(
        const ApiFailure(FailureKind.rateLimited, retryAfterSeconds: 90),
        tr,
        secondsLeft: 12,
      ),
      '<error_rateLimited:12>',
    );
    expect(
      failureMessage(const ApiFailure(FailureKind.rateLimited), tr),
      '<error_rateLimitedLater:SECONDS>',
    );
  });

  test('a 400 without a code on sign-in is an invalid phone', () {
    expect(
      signInFailureKey(const ApiFailure(FailureKind.validation, status: 400)),
      'error_invalidPhone',
    );
    expect(
      signInFailureKey(
        const ApiFailure(FailureKind.unauthorized, code: 'INVALID_CREDENTIALS'),
      ),
      'error_invalidCredentials',
    );
    // A 401 without a code on sign-in is still a refused sign-in, not an ended session.
    expect(
      signInFailureKey(const ApiFailure(FailureKind.unauthorized, status: 401)),
      'error_invalidCredentials',
    );
  });
}
