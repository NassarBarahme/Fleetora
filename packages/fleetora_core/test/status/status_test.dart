import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/painting.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test(
    'every parcel status, including legacy values, has an explicit tone',
    () {
      expect(ShipmentStatus.values.map((s) => s.wire), [
        'CREATED',
        'RECEIVED_FROM_MERCHANT',
        'AT_WAREHOUSE',
        'ASSIGNED',
        'OUT_FOR_DELIVERY',
        'DELIVERED',
        'FAILED_DELIVERY',
        'RETURN_IN_PROGRESS',
        'RETURNED_TO_WAREHOUSE',
        'RETURNED_TO_MERCHANT',
        'CANCELLED',
        'READY_FOR_DISPATCH',
        'PICKED_UP',
        'RESCHEDULED',
        'ON_HOLD',
        'RETURNED',
      ]);
      for (final status in ShipmentStatus.values) {
        expect(
          statusTones.containsKey(status.wire),
          isTrue,
          reason: status.wire,
        );
      }
    },
  );

  test('parcel tones mirror frontend/components/ui/status-map.ts', () {
    const expected = {
      ShipmentStatus.created: StatusTone.neutral,
      ShipmentStatus.receivedFromMerchant: StatusTone.info,
      ShipmentStatus.atWarehouse: StatusTone.info,
      ShipmentStatus.assigned: StatusTone.info,
      ShipmentStatus.outForDelivery: StatusTone.info,
      ShipmentStatus.delivered: StatusTone.success,
      ShipmentStatus.failedDelivery: StatusTone.danger,
      ShipmentStatus.returnInProgress: StatusTone.warning,
      ShipmentStatus.returnedToWarehouse: StatusTone.warning,
      ShipmentStatus.returnedToMerchant: StatusTone.success,
      ShipmentStatus.cancelled: StatusTone.danger,
      ShipmentStatus.readyForDispatch: StatusTone.info,
      ShipmentStatus.pickedUp: StatusTone.info,
      ShipmentStatus.rescheduled: StatusTone.warning,
      ShipmentStatus.onHold: StatusTone.warning,
      ShipmentStatus.returned: StatusTone.warning,
    };
    expect(expected.keys.toSet(), ShipmentStatus.values.toSet());
    for (final entry in expected.entries) {
      expect(entry.key.tone, entry.value, reason: entry.key.wire);
      expect(statusTone(entry.key.wire), entry.value);
    }
  });

  test(
    'priority and account tones; unknown values are neutral, never guessed',
    () {
      expect(ShipmentPriority.values.map((p) => p.wire), [
        'NORMAL',
        'HIGH',
        'URGENT',
      ]);
      expect(ShipmentPriority.urgent.tone, StatusTone.danger);
      expect(ShipmentPriority.high.tone, StatusTone.warning);
      expect(ShipmentPriority.normal.tone, StatusTone.neutral);
      expect(statusTone('SUSPENDED'), StatusTone.danger);
      expect(statusTone('OFFBOARDED'), StatusTone.neutral);
      expect(statusTone('SOMETHING_NEW'), StatusTone.neutral);
      expect(ShipmentStatus.fromWire('SOMETHING_NEW'), isNull);
      expect(
        ShipmentStatus.fromWire('OUT_FOR_DELIVERY'),
        ShipmentStatus.outForDelivery,
      );
      expect(ShipmentPriority.fromWire('LOW'), isNull);
    },
  );

  test('every tone has DESIGN_SYSTEM foreground/background/border tokens', () {
    expect(
      FleetoraColors.toneColors(StatusTone.success).foreground,
      const Color(0xff166534),
    );
    expect(
      FleetoraColors.toneColors(StatusTone.warning).background,
      const Color(0xfffbf3e7),
    );
    expect(
      FleetoraColors.toneColors(StatusTone.danger).foreground,
      const Color(0xffb42332),
    );
    expect(
      FleetoraColors.toneColors(StatusTone.info).border,
      const Color(0xffc9ddf1),
    );
    expect(
      FleetoraColors.toneColors(StatusTone.neutral).foreground,
      const Color(0xff526579),
    );
  });
}
