import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/networking/resilience.dart';
import '../../core/session/driver_session.dart';
import '../app_config/app_config.dart';
import 'data/custody_repository.dart';

/// The parcels waiting for the signed-in driver's receipt confirmation
/// (DRIVER_API_V1 §10.1), first page. Rebuilt per driver, so another
/// driver's parcels never show after a session change; in memory only
/// (OD-161). A failure is an error value the callers stay silent about.
final pendingCustodyProvider = FutureProvider.autoDispose<PendingCustody>((
  ref,
) async {
  final driverId = ref.watch(
    sessionProvider.select((session) => session.asData?.value?.id),
  );
  if (driverId == null) throw const ApiFailure(FailureKind.unauthorized);
  return ref.watch(custodyRepositoryProvider).pending();
}, retry: noProviderRetry);

/// OD-233: true only when the company requires a confirmed receipt before
/// start-delivery (app-config flag) and this parcel is known to wait for
/// it. Flag false or unknown, or the pending list unknown: false, so the
/// screen behaves exactly as before (the server still decides).
final custodyBlocksStartProvider = Provider.autoDispose.family<bool, String>((
  ref,
  parcelId,
) {
  if (ref.watch(requireCustodyFlagProvider) != true) return false;
  final pending = ref.watch(pendingCustodyProvider).asData?.value;
  return pending?.containsParcel(parcelId) ?? false;
});
