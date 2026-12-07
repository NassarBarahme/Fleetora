/// Which stored token a call presents as its bearer credential.
enum CredentialKind { access, refresh }

/// The authentication endpoints of one app, injected into [ApiClient].
///
/// The package hard-codes no path: each app passes its own contract
/// (e.g. the driver app passes the `/driver/auth/*` paths of DRIVER_API_V1).
class AuthPaths {
  const AuthPaths({
    required this.signIn,
    required this.refresh,
    required this.logout,
    this.logoutCredential = CredentialKind.access,
  });
  final String signIn;
  final String refresh;
  final String logout;

  /// The token sent to [logout]. The refresh endpoint always receives the refresh token.
  final CredentialKind logoutCredential;

  /// Throws [ArgumentError] unless every path is an absolute API path.
  void validate() {
    for (final path in [signIn, refresh, logout]) {
      if (!isApiPath(path)) {
        throw ArgumentError.value(path, 'path', 'Must be an absolute API path');
      }
    }
  }
}

/// Same-origin absolute path: starts with one `/` and has no scheme.
bool isApiPath(String path) =>
    path.startsWith('/') && !path.startsWith('//') && !path.contains('://');
