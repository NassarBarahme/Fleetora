/// WhatsApp chat link for a recipient's mobile phone (owner redesign task):
/// `https://wa.me/<country code and number>`, digits only. The national form
/// decides the country: 059 and 056 (Palestinian operators) go to +970, the
/// other 05x mobile prefixes (050, 052, 053, 054, 055, 058) to +972. Anything
/// else (landlines, foreign or unknown numbers) gives null and the button is
/// hidden. Arabic-Indic and Persian digits, spaces and dashes are accepted.
Uri? whatsAppUri(String? phone) {
  if (phone == null) return null;
  var digits = phone
      .replaceAllMapped(
        RegExp('[٠-٩]'),
        (m) => '${m[0]!.codeUnitAt(0) - 0x0660}',
      )
      .replaceAllMapped(
        RegExp('[۰-۹]'),
        (m) => '${m[0]!.codeUnitAt(0) - 0x06f0}',
      )
      .replaceAll(RegExp(r'[\s\-()]'), '');
  if (digits.startsWith('+')) digits = '00${digits.substring(1)}';
  if (!RegExp(r'^[0-9]+$').hasMatch(digits)) return null;
  // The national form 05XXXXXXXX, whatever the written country code.
  for (final code in const ['00970', '00972']) {
    if (digits.startsWith(code)) digits = '0${digits.substring(code.length)}';
  }
  final national = RegExp(r'^05([0-9])([0-9]{7})$').firstMatch(digits);
  if (national == null) return null;
  final operator = national[1]!;
  final country = switch (operator) {
    '9' || '6' => '970',
    '0' || '2' || '3' || '4' || '5' || '8' => '972',
    _ => null,
  };
  if (country == null) return null;
  return Uri.parse('https://wa.me/${country}5$operator${national[2]}');
}
