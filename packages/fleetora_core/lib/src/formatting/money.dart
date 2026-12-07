/// Minor-unit precision per company currency (DRIVER_API_V1 §7).
const Map<String, int> currencyPrecision = {
  'ILS': 2,
  'USD': 2,
  'EUR': 2,
  'JOD': 3,
};

/// Owner decision (2026-12-07): ILS shows "25 ₪" / "12.50 ₪"; other
/// currencies show the ISO code after the amount ("5.250 JOD"). Latin digits
/// in every locale; a whole amount drops its zero fraction, otherwise the
/// fraction is shown to the currency's precision.
///
/// Formats the server's decimal string only: no floating point and no money
/// arithmetic. More fraction digits than the currency's precision, malformed
/// decimals and unknown currencies throw [FormatException]. Render LTR.
String formatMoney(String amount, String currency) {
  final precision = currencyPrecision[currency];
  if (precision == null) throw const FormatException('Unsupported currency');
  final match = RegExp(r'^(-?)(\d+)(?:\.(\d+))?$').firstMatch(amount);
  if (match == null) throw const FormatException('Invalid monetary decimal');
  final fraction = match.group(3) ?? '';
  if (fraction.length > precision) {
    throw const FormatException('More decimals than the currency precision');
  }
  final digits = match.group(2)!.replaceFirst(RegExp(r'^0+(?=\d)'), '');
  final whole = !fraction.contains(RegExp('[1-9]'));
  final zero = whole && digits == '0';
  final text = StringBuffer(zero ? '' : match.group(1)!);
  for (var i = 0; i < digits.length; i++) {
    if (i > 0 && (digits.length - i) % 3 == 0) text.write(',');
    text.write(digits[i]);
  }
  if (!whole) text.write('.${fraction.padRight(precision, '0')}');
  return '$text ${currency == 'ILS' ? '₪' : currency}';
}
