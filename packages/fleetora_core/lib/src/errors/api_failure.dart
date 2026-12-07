enum FailureKind {
  network,
  unauthorized,
  forbidden,
  notFound,
  conflict,
  validation,
  rateLimited,
  server,
  invalidResponse,
  sessionChanged,
}

/// A refused or unreadable API call.
///
/// [code] is the backend's optional machine code (e.g. `INVALID_CREDENTIALS`,
/// `REVISION_CONFLICT`); clients must tolerate its absence. [retryAfterSeconds]
/// is set for 429 responses that state it.
class ApiFailure implements Exception {
  const ApiFailure(this.kind, {this.status, this.code, this.retryAfterSeconds});
  final FailureKind kind;
  final int? status;
  final String? code;
  final int? retryAfterSeconds;
  // Deliberately excludes server messages, credentials and request URLs.
  @override
  String toString() =>
      'ApiFailure(${kind.name}, $status${code == null ? '' : ', $code'})';
}
