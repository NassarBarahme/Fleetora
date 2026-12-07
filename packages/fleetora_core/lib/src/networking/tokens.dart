/// The access/refresh token pair returned by sign-in and refresh.
class Tokens {
  const Tokens({required this.accessToken, required this.refreshToken});
  final String accessToken;
  final String refreshToken;

  /// Strict: both tokens must be non-empty strings; other fields are ignored.
  factory Tokens.fromJson(Map<String, Object?> json) {
    final access = json['accessToken'];
    final refresh = json['refreshToken'];
    if (access is! String ||
        access.isEmpty ||
        refresh is! String ||
        refresh.isEmpty) {
      throw const FormatException('Invalid token pair');
    }
    return Tokens(accessToken: access, refreshToken: refresh);
  }

  Map<String, Object?> toJson() => {
    'accessToken': accessToken,
    'refreshToken': refreshToken,
  };
}
