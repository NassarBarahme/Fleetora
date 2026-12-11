/// Semantic version precedence (semver.org §11) for the update gate
/// (OD-177): MAJOR.MINOR.PATCH compared as numbers, a pre-release sorts
/// before its release, build metadata (`+…`) is ignored. A leading "v" is
/// not accepted. Returns null when either value is not a semantic version,
/// so a malformed value can never block the driver.
int? compareSemver(String a, String b) {
  final x = _parse(a), y = _parse(b);
  if (x == null || y == null) return null;
  for (var i = 0; i < 3; i++) {
    final c = x.core[i].compareTo(y.core[i]);
    if (c != 0) return c.sign;
  }
  final left = x.pre, right = y.pre;
  if (left == right) return 0;
  if (left == null) return 1;
  if (right == null) return -1;
  final l = left.split('.'), r = right.split('.');
  for (var i = 0; i < l.length || i < r.length; i++) {
    if (i >= l.length) return -1;
    if (i >= r.length) return 1;
    if (l[i] == r[i]) continue;
    final ln = int.tryParse(l[i]), rn = int.tryParse(r[i]);
    if (ln != null && rn != null) return ln.compareTo(rn).sign;
    if (ln != null) return -1;
    if (rn != null) return 1;
    return l[i].compareTo(r[i]).sign;
  }
  return 0;
}

final _semver = RegExp(
  r'^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)'
  r'(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?'
  r'(?:\+[0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*)?$',
);

({List<int> core, String? pre})? _parse(String value) {
  final match = _semver.firstMatch(value.trim());
  if (match == null) return null;
  return (
    core: [for (var i = 1; i <= 3; i++) int.parse(match[i]!)],
    pre: match[4],
  );
}

/// True only when both versions are valid and [installed] is lower than
/// [minimum]; any doubt is false (fail open).
bool isBelowMinimum(String? installed, String? minimum) {
  if (installed == null || minimum == null) return false;
  final compared = compareSemver(installed, minimum);
  return compared != null && compared < 0;
}
