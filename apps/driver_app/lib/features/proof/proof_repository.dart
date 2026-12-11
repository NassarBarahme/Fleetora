import 'dart:typed_data';

import 'package:dio/dio.dart' show DioMediaType, FormData, MultipartFile;
import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/session/driver_session.dart';
import '../tasks/data/tasks_repository.dart';

/// `POST /driver/parcels/:id/proof` (DRIVER_API_V1 §11.2): one JPEG and the
/// Idempotency-Key that makes a manual retry safe. Never retried by itself.
abstract interface class ProofRepository {
  Future<String> upload(
    String parcelId,
    Uint8List jpeg, {
    required String idempotencyKey,
  });
}

class ApiProofRepository implements ProofRepository {
  ApiProofRepository(this._client);
  final ApiClient _client;

  @override
  Future<String> upload(
    String parcelId,
    Uint8List jpeg, {
    required String idempotencyKey,
  }) async {
    final body = objectJson(
      await _client.request(
        '/driver/parcels/${Uri.encodeComponent(parcelId)}/proof',
        method: 'POST',
        headers: {'Idempotency-Key': idempotencyKey},
        data: FormData.fromMap({
          // A neutral file name: never a tracking number or a person's name.
          'photo': MultipartFile.fromBytes(
            jpeg,
            filename: 'proof.jpg',
            contentType: DioMediaType('image', 'jpeg'),
          ),
        }),
      ),
    );
    final id = body['proofId'];
    if (id is! String || id.isEmpty) {
      throw const ApiFailure(FailureKind.invalidResponse);
    }
    return id;
  }
}

/// Sample data: accepts any photo (never in release builds).
class MockProofRepository implements ProofRepository {
  final Map<String, String> _byKey = {};
  @override
  Future<String> upload(
    String parcelId,
    Uint8List jpeg, {
    required String idempotencyKey,
  }) async =>
      _byKey.putIfAbsent(idempotencyKey, () => 'proof-${_byKey.length + 1}');
}

final proofRepositoryProvider = Provider<ProofRepository>(
  (ref) => switch (ref.watch(tasksSourceProvider)) {
    TasksSource.mock => MockProofRepository(),
    TasksSource.api => ApiProofRepository(ref.watch(clientProvider)),
    null => throw StateError('DRIVER_TASKS_SOURCE is not valid'),
  },
);
