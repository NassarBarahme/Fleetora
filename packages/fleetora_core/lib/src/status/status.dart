/// Presentation tone of a status. Mirrors `frontend/components/ui/status-map.ts`
/// (the status colour source of truth). This map never authorizes transitions.
enum StatusTone { success, warning, danger, info, neutral }

const Map<String, StatusTone> statusTones = {
  'ACTIVE': StatusTone.success,
  'APPROVED': StatusTone.success,
  'ACCEPTED': StatusTone.success,
  'DELIVERED': StatusTone.success,
  'PAID': StatusTone.success,
  'RETURNED_TO_MERCHANT': StatusTone.success,
  'COMPLETED': StatusTone.success,
  'VERIFIED_DELIVERY': StatusTone.success,
  'VERIFIED_RETURN_HANDOFF': StatusTone.success,
  'RECEIVED': StatusTone.success,
  'RECORDED': StatusTone.success,
  'PENDING': StatusTone.warning,
  'INVITED': StatusTone.warning,
  'ON_BREAK': StatusTone.warning,
  'EXPIRED': StatusTone.warning,
  'ON_HOLD': StatusTone.warning,
  'RESCHEDULED': StatusTone.warning,
  'HIGH': StatusTone.warning,
  'RETURN_IN_PROGRESS': StatusTone.warning,
  'RETURNED': StatusTone.warning,
  'RETURNED_TO_WAREHOUSE': StatusTone.warning,
  'GRACE': StatusTone.warning,
  'REQUESTED': StatusTone.warning,
  'PROPOSED': StatusTone.warning,
  'PENDING_ACTIVATION': StatusTone.warning,
  'ENDING_SOON': StatusTone.warning,
  'NO_INVITATION': StatusTone.warning,
  'SUSPENDED': StatusTone.danger,
  'REJECTED': StatusTone.danger,
  'FAILED': StatusTone.danger,
  'FAILED_DELIVERY': StatusTone.danger,
  'CANCELLED': StatusTone.danger,
  'REVOKED': StatusTone.danger,
  'URGENT': StatusTone.danger,
  'DAMAGED': StatusTone.danger,
  'ACCESS_REVOKED': StatusTone.danger,
  'READ_ONLY': StatusTone.danger,
  'RECEIVED_FROM_MERCHANT': StatusTone.info,
  'AT_WAREHOUSE': StatusTone.info,
  'ASSIGNED': StatusTone.info,
  'OUT_FOR_DELIVERY': StatusTone.info,
  'PICKED_UP': StatusTone.info,
  'READY_FOR_DISPATCH': StatusTone.info,
  'FINALIZED': StatusTone.info,
  'ISSUED': StatusTone.info,
  'CONFIRMED': StatusTone.info,
  'OFFLINE': StatusTone.neutral,
  'INACTIVE': StatusTone.neutral,
  'DRAFT': StatusTone.neutral,
  'CREATED': StatusTone.neutral,
  'NORMAL': StatusTone.neutral,
  'USED': StatusTone.neutral,
  'OFFBOARDED': StatusTone.neutral,
  'NONE': StatusTone.neutral,
  'PAUSED': StatusTone.neutral,
  'ENDED': StatusTone.neutral,
  'VOIDED': StatusTone.neutral,
  'ARCHIVED': StatusTone.neutral,
};

/// Unknown values are neutral, never guessed.
StatusTone statusTone(String value) => statusTones[value] ?? StatusTone.neutral;

/// Parcel status (DRIVER_API_V1 §7), including legacy values seen in old data.
enum ShipmentStatus {
  created('CREATED'),
  receivedFromMerchant('RECEIVED_FROM_MERCHANT'),
  atWarehouse('AT_WAREHOUSE'),
  assigned('ASSIGNED'),
  outForDelivery('OUT_FOR_DELIVERY'),
  delivered('DELIVERED'),
  failedDelivery('FAILED_DELIVERY'),
  returnInProgress('RETURN_IN_PROGRESS'),
  returnedToWarehouse('RETURNED_TO_WAREHOUSE'),
  returnedToMerchant('RETURNED_TO_MERCHANT'),
  cancelled('CANCELLED'),
  readyForDispatch('READY_FOR_DISPATCH'),
  pickedUp('PICKED_UP'),
  rescheduled('RESCHEDULED'),
  onHold('ON_HOLD'),
  returned('RETURNED');

  const ShipmentStatus(this.wire);
  final String wire;
  StatusTone get tone => statusTone(wire);

  /// `null` for a value this client does not know.
  static ShipmentStatus? fromWire(String value) {
    for (final status in values) {
      if (status.wire == value) return status;
    }
    return null;
  }
}

enum ShipmentPriority {
  normal('NORMAL'),
  high('HIGH'),
  urgent('URGENT');

  const ShipmentPriority(this.wire);
  final String wire;
  StatusTone get tone => statusTone(wire);

  static ShipmentPriority? fromWire(String value) {
    for (final priority in values) {
      if (priority.wire == value) return priority;
    }
    return null;
  }
}
