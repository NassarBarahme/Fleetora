import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../errors/api_failure.dart';
import '../networking/api_client.dart';

/// Session lifecycle shared by the apps: restore from storage, sign in, load
/// the identity, follow token refresh, and end the session (OD-61).
///
/// An app supplies its client provider and its identity call (e.g. its
/// `.../me` endpoint); the identity type [T] stays in the app.
abstract class SessionControllerBase<T> extends AsyncNotifier<T?> {
  /// `ref.watch(<app client provider>)`.
  @protected
  ApiClient watchClient();

  /// `ref.read(<app client provider>)`.
  @protected
  ApiClient readClient();

  /// Loads the signed-in identity. Pass [replayed] through to `request`.
  @protected
  Future<T> fetchIdentity(ApiClient client, {required bool replayed});

  /// Whether an identity failure ends the session. OD-61: only 401 by default;
  /// a 403 never signs the user out.
  @protected
  bool endsSession(ApiFailure failure) =>
      failure.kind == FailureKind.unauthorized;

  /// Called once the state is signed out. Show the OD-61 notice for
  /// [SessionEndReason.expired].
  @protected
  void onSessionEnded(SessionEndReason reason) {}

  @override
  Future<T?> build() async {
    final client = watchClient();
    client.onSessionEnded = (reason) {
      if (!ref.mounted) return;
      state = const AsyncData(null);
      onSessionEnded(reason);
    };
    client.onRefreshed = () async {
      final generation = client.generation;
      try {
        final identity = await fetchIdentity(client, replayed: true);
        if (!ref.mounted || generation != client.generation) return;
        state = AsyncData(identity);
      } on Object catch (error) {
        if (!ref.mounted || generation != client.generation) rethrow;
        if (error is ApiFailure && endsSession(error)) await client.clear();
        rethrow;
      }
    };
    if (!await client.restore()) return null;
    try {
      return await fetchIdentity(client, replayed: false);
    } on ApiFailure catch (failure) {
      // The client already cleared an ended session; restore lands signed out.
      if (failure.kind == FailureKind.unauthorized) return null;
      rethrow;
    }
  }

  Future<void> signIn(Map<String, Object?> credentials) async {
    final client = readClient();
    await client.signIn(credentials);
    final generation = client.generation;
    try {
      final identity = await fetchIdentity(client, replayed: false);
      if (!ref.mounted || generation != client.generation) return;
      state = AsyncData(identity);
    } on Object {
      if (ref.mounted && generation == client.generation) {
        await client.clear(reason: SessionEndReason.signedOut);
      }
      rethrow;
    }
  }

  Future<void> logout() => readClient().logout();

  /// Re-reads the identity; transient failures keep the current state.
  Future<void> refreshIdentity() async {
    if (state.asData?.value == null) return;
    final client = readClient();
    final generation = client.generation;
    try {
      final identity = await fetchIdentity(client, replayed: false);
      if (!ref.mounted || generation != client.generation) return;
      state = AsyncData(identity);
    } on ApiFailure catch (error) {
      if (!ref.mounted || generation != client.generation) return;
      if (endsSession(error)) await client.clear();
    } on Object {
      return;
    }
  }
}
