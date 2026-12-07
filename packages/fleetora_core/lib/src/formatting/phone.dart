/// OD-28 input normalization: Palestinian 059/056 before Israeli 05x, to E.164.
String? normalizeMobilePhone(String input) {
  if (input.length > 40 || !RegExp(r'^[+\d ()-]+$').hasMatch(input)) {
    return null;
  }
  var phone = input.replaceAll(RegExp(r'[ ()-]'), '');
  if (phone.startsWith('00')) phone = '+${phone.substring(2)}';
  if (RegExp(r'^05[69]\d{7}$').hasMatch(phone)) {
    phone = '+970${phone.substring(1)}';
  } else if (RegExp(r'^05\d{8}$').hasMatch(phone)) {
    phone = '+972${phone.substring(1)}';
  }
  return RegExp(r'^\+(9705[69]\d{7}|9725\d{8})$').hasMatch(phone)
      ? phone
      : null;
}

/// OD-40 display, mirroring `frontend/lib/phone.ts`: +970/+972 numbers show in
/// national groups ("059 910 0202", landline "02 233 4455"); others unchanged.
/// Render with `TextDirection.ltr`. Links keep E.164.
String formatPhoneDisplay(String? value) {
  if (value == null || value.isEmpty) return '—';
  final compact = value.replaceAll(RegExp(r'[\s()-]'), '');
  final national = RegExp(r'^\+97[02](\d{8,9})$').firstMatch(compact)?.group(1);
  final local = national != null
      ? '0$national'
      : RegExp(r'^(05\d{8}|0[2489]\d{7})$').hasMatch(compact)
      ? compact
      : null;
  if (local == null) return value;
  return local.length == 10
      ? '${local.substring(0, 3)} ${local.substring(3, 6)} ${local.substring(6)}'
      : '${local.substring(0, 2)} ${local.substring(2, 5)} ${local.substring(5)}';
}
