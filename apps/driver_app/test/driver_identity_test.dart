import 'package:fleetora_core/fleetora_core.dart';
import 'package:fleetora_driver/core/session/driver_identity.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/fakes.dart';

void main() {
  test('parses the /driver/auth/me shape', () {
    final identity = DriverIdentity.fromJson(me(suspended: true));
    expect(identity.id, 'user-1');
    expect(identity.workerId, 'worker-1');
    expect(identity.companyId, 'company-1');
    expect(identity.phone, '+970599100202');
    expect(identity.suspended, isTrue);
    expect(identity.offboarded, isFalse);
  });

  final invalid = <String, Map<String, Object?>>{
    'a non-driver role': {...me(), 'role': 'ADMIN'},
    'a missing worker': {...me()}..remove('workerId'),
    'a non-boolean state': {...me(), 'offboarded': 'false'},
    'an empty id': {...me(), 'id': ''},
  };
  invalid.forEach((name, json) {
    test('rejects $name as an invalid response', () {
      expect(
        () => DriverIdentity.fromJson(json),
        throwsA(
          isA<ApiFailure>().having(
            (f) => f.kind,
            'kind',
            FailureKind.invalidResponse,
          ),
        ),
      );
    });
  });
}
