import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';

import '../errors/error_reporter.dart';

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

/// [redact] plus tracking numbers (OD-227), for text that may leave the
/// phone through an [ErrorReporter]: the local log keeps tracking numbers
/// for support (OD-162), a report never does. Matches the canonical ten
/// digits and the grouped display form ("100 000 0007", OD-27).
String redactForReport(String text) => redact(text).replaceAll(
  RegExp(r'(?<![\d.])[1-9]\d{2}[  ]?\d{3}[  ]?\d{4}(?![\d.])'),
  '[tracking]',
);

/// The reporter the global handlers use; [installErrorReporting] sets it.
ErrorReporter _reporter = const NoopErrorReporter();

/// Writes [error] to the log (OD-162) and hands a redacted [ErrorReport] to
/// [reporter] (OD-227; the no-op default sends nothing). Release: one
/// redacted line, no stack trace. Debug and profile: the redacted message
/// and the stack trace. A failing reporter never breaks error handling.
void reportError(
  Object error,
  StackTrace? stack, {
  bool release = kReleaseMode,
  void Function(String line) sink = _debugSink,
  ErrorReporter? reporter,
  String source = 'flutter',
}) {
  final message = redact(error.toString());
  if (release) {
    sink('Fleetora error: ${error.runtimeType}: $message');
  } else {
    sink('Fleetora error: $message');
    if (stack != null) sink(redact(stack.toString()));
  }
  try {
    (reporter ?? _reporter).report(
      errorReportOf(error, stack, source: source, release: release),
    );
  } on Object {
    // The reporter is optional plumbing: its failure is not the app's.
  }
}

void _debugSink(String line) => debugPrint(line);

/// Routes framework and uncaught errors through [reportError], so nothing
/// sensitive reaches logcat or [reporter] from Flutter's default handlers.
/// A widget that fails to build shows [calmErrorWidget] in profile and
/// release builds; debug keeps Flutter's red screen for developers.
void installErrorReporting({
  ErrorReporter reporter = const NoopErrorReporter(),
  void Function(String line) sink = _debugSink,
  bool release = kReleaseMode,
  bool calmErrors = !kDebugMode,
}) {
  _reporter = reporter;
  FlutterError.onError = (details) => reportError(
    details.exception,
    details.stack,
    release: release,
    sink: sink,
    reporter: reporter,
  );
  PlatformDispatcher.instance.onError = (error, stack) {
    reportError(
      error,
      stack,
      release: release,
      sink: sink,
      reporter: reporter,
      source: 'platform',
    );
    return true;
  };
  if (calmErrors) ErrorWidget.builder = calmErrorWidget;
}

/// What replaces a widget that failed to build (OD-227): a calm message in
/// both languages, never the error text. It has no context of its own, so
/// it carries its own direction and style.
Widget calmErrorWidget(FlutterErrorDetails details) => const ColoredBox(
  color: FleetoraColors.background,
  child: Center(
    child: Padding(
      padding: EdgeInsets.all(24),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(
            'حدث خطأ. ارجع وحاول مرة أخرى.',
            textDirection: TextDirection.rtl,
            textAlign: TextAlign.center,
            style: _calmStyle,
          ),
          SizedBox(height: 8),
          Text(
            'Something went wrong. Go back and try again.',
            textDirection: TextDirection.ltr,
            textAlign: TextAlign.center,
            style: _calmStyle,
          ),
        ],
      ),
    ),
  ),
);

const _calmStyle = TextStyle(
  color: FleetoraColors.navy,
  fontSize: 16,
  height: 1.5,
  decoration: TextDecoration.none,
);
