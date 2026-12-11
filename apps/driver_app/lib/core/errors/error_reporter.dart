import '../security/redact.dart';

/// One app error, already redacted for leaving the phone (OD-227): no
/// tokens, phones, e-mails, coordinates, amounts, names, addresses or
/// tracking numbers. A reporter never sees the raw error.
class ErrorReport {
  const ErrorReport({
    required this.type,
    required this.message,
    required this.source,
    this.stack,
  });

  /// The error's runtime type, e.g. `StateError`.
  final String type;

  /// The redacted message ([redactForReport]).
  final String message;

  /// Where it was caught: `flutter` (framework) or `platform` (uncaught).
  final String source;

  /// The redacted stack trace; null in release builds, which keep none.
  final String? stack;
}

/// The seam for a crash-reporting vendor (OD-227). The app ships
/// [NoopErrorReporter]: nothing is sent anywhere. A vendor is plugged in
/// later with one class implementing this interface, passed to
/// `installErrorReporting` in `main.dart`, after the owner chooses the
/// vendor and its privacy review is done (an open owner decision).
abstract interface class ErrorReporter {
  void report(ErrorReport report);
}

/// The default: drops every report. Nothing leaves the phone.
class NoopErrorReporter implements ErrorReporter {
  const NoopErrorReporter();

  @override
  void report(ErrorReport report) {}
}

/// Builds the report a reporter receives: every text field goes through
/// [redactForReport], and release builds carry no stack trace.
ErrorReport errorReportOf(
  Object error,
  StackTrace? stack, {
  required String source,
  required bool release,
}) => ErrorReport(
  type: error.runtimeType.toString(),
  message: redactForReport(error.toString()),
  source: source,
  stack: release || stack == null ? null : redactForReport(stack.toString()),
);
