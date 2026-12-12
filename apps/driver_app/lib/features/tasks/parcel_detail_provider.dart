import 'dart:async';

import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/networking/resilience.dart';
import '../../core/session/driver_session.dart';
import 'data/task.dart';
import 'data/tasks_repository.dart';

/// Builds the read-only map for a pin. The default is the core MapLibre
/// [PinPreview]; tests replace it because the map view needs a device.
final pinMapBuilderProvider =
    Provider<Widget Function(GeoPin pin, String semanticLabel)>(
      (ref) =>
          (pin, label) => PinPreview(
            pin: pin,
            mapStyleUrl: AppConfig.mapStyleUrl,
            semanticLabel: label,
          ),
    );

/// `GET /driver/parcels/:id` for the signed-in driver.
final parcelDetailProvider = FutureProvider.autoDispose
    .family<ParcelDetail, String>((ref, id) async {
      final driverId = ref.watch(
        sessionProvider.select((session) => session.asData?.value?.id),
      );
      if (driverId == null) throw const ApiFailure(FailureKind.unauthorized);
      try {
        return await ref.watch(tasksRepositoryProvider).parcel(id);
      } on ApiFailure catch (failure) {
        if (failure.code == 'DRIVER_OFFBOARDED') {
          unawaited(ref.read(sessionProvider.notifier).refreshIdentity());
        }
        rethrow;
      }
      // OD-161: the client retries a GET at most twice; nothing more here.
    }, retry: noProviderRetry);
