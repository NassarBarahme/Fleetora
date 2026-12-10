import 'package:flutter/foundation.dart';

/// OD-162: removes personal and secret data from text before it is logged:
/// tokens (JWTs, `Bearer`, token fields), phone numbers, e-mail addresses,
/// coordinates, money amounts with a currency, query strings and the values
/// of sensitive JSON fields (names, addresses, notes, amounts, passwords).
/// Ids, tracking numbers, status codes and plain diagnostics stay readable.
String redact(String text) {
  var out = text;
  // Values of sensitive fields, in JSON ("key":"value" / "key":123) or k=v.
  out = out.replaceAllMapped(
    RegExp(
      '("?)(${_sensitiveKeys.join('|')})("?\\s*[:=]\\s*)("(?:[^"\\\\]|\\\\.)*"|[^,}\\s&]+)',
      caseSensitive: false,
    ),
    (m) => '${m[1]}${m[2]}${m[3]}"[redacted]"',
  );
  out = out.replaceAllMapped(
    RegExp(r'\b(Bearer)\s+[A-Za-z0-9._~+/=-]+', caseSensitive: false),
    (m) => '${m[1]} [redacted]',
  );
  // JWTs anywhere.
  out = out.replaceAll(
    RegExp(r'\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+'),
    '[token]',
  );
  // Query strings carry search text and filters.
  out = out.replaceAll(RegExp(r'\?[^\s"]+'), '?[redacted]');
  out = out.replaceAll(
    RegExp(r'[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}'),
    '[email]',
  );
  // Money with a currency, either side, digits possibly grouped.
  const amount = r'\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?';
  out = out.replaceAll(
    RegExp('(?:$amount)\\s*(?:₪|ILS|USD|EUR|JOD)|(?:₪|ILS|USD|EUR|JOD)\\s*(?:$amount)'),
    '[amount]',
  );
  // Coordinates: decimals with at least 4 fraction digits.
  out = out.replaceAll(RegExp(r'-?\b\d{1,3}\.\d{4,}\b'), '[coordinate]');
  // Phones: +970/+972 E.164 and local 05x numbers, with spaces or dashes.
  out = out.replaceAll(
    RegExp(r'(?:\+97[02]|\b0)5\d(?:[ -]?\d){7}\b'),
    '[phone]',
  );
  return out;
}

const _sensitiveKeys = [
  'accessToken',
  'refreshToken',
  'token',
  'password',
  'idempotencyKey',
  'recipientName',
  'recipientPhone',
  'secondaryPhone',
  'phone',
  'name',
  'destination\\w*',
  'address',
  'pickupAddress',
  'instructions',
  'customerNotes',
  'notes?',
  'description',
  'amount\\w*',
  'codAmount',
  'latitude',
  'longitude',
  'lat',
  'lng',
  'lon',
  'accuracy',
  'speed',
  'heading',
];

/// Writes [error] to the log (OD-162). Release: one redacted line, no stack
/// trace. Debug and profile: the redacted message and the stack trace.
void reportError(
  Object error,
  StackTrace? stack, {
  bool release = kReleaseMode,
  void Function(String line) sink = _debugSink,
}) {
  final message = redact(error.toString());
  if (release) {
    sink('Fleetora error: ${error.runtimeType}: $message');
    return;
  }
  sink('Fleetora error: $message');
  if (stack != null) sink(redact(stack.toString()));
}

void _debugSink(String line) => debugPrint(line);

/// Routes framework and uncaught errors through [reportError], so nothing
/// sensitive reaches logcat from Flutter's default handlers.
void installErrorReporting() {
  FlutterError.onError = (details) =>
      reportError(details.exception, details.stack);
  PlatformDispatcher.instance.onError = (error, stack) {
    reportError(error, stack);
    return true;
  };
}
