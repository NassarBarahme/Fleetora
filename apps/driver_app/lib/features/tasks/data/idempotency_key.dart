import 'dart:math';

import 'package:flutter_riverpod/flutter_riverpod.dart';

const _alphabet =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/// A new `idempotencyKey` for one COD delivery attempt (DRIVER_API_V1 §3.3,
/// `[A-Za-z0-9_-]{16,100}`): 32 characters from a secure random source.
/// Made when the confirm dialog opens and kept only in memory (BR-123).
String newIdempotencyKey([Random? random]) {
  final source = random ?? Random.secure();
  return String.fromCharCodes([
    for (var i = 0; i < 32; i++)
      _alphabet.codeUnitAt(source.nextInt(_alphabet.length)),
  ]);
}

final idempotencyKeyProvider = Provider<String Function()>(
  (ref) => newIdempotencyKey,
);
