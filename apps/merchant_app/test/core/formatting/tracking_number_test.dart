import 'package:flutter_test/flutter_test.dart';
import 'package:fleetora_merchant/core/formatting/value_format.dart';

void main() {
  test(
    'OD-27 groups numeric tracking text without changing legacy references',
    () {
      expect(trackingNumberText('4827391055'), '482 739 1055');
      expect(trackingNumberText('FL-ABC'), 'FL-ABC');
      expect(trackingNumberText('1234'), '1234');
    },
  );
}
