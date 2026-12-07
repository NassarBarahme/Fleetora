import 'package:intl/intl.dart';

/// Formats the server's decimal string without a floating point conversion and
/// without client-side money arithmetic: the digits shown are the digits sent.
String exactMoney(String amount, String currency, String locale) {
  final match = RegExp(r'^(-?)(\d+)(?:\.(\d+))?$').firstMatch(amount);
  if (match == null) throw const FormatException('Invalid monetary decimal');
  final symbols = NumberFormat.decimalPattern(
    locale.startsWith('ar') ? 'ar_EG' : locale,
  ).symbols;
  final digits = match.group(2)!;
  final grouped = StringBuffer(match.group(1)!);
  for (var i = 0; i < digits.length; i++) {
    if (i > 0 && (digits.length - i) % 3 == 0) grouped.write(symbols.GROUP_SEP);
    grouped.write(digits[i]);
  }
  final fraction = match.group(3);
  if (fraction != null) grouped.write('${symbols.DECIMAL_SEP}$fraction');
  final zero = symbols.ZERO_DIGIT.runes.first;
  final localized = grouped.toString().replaceAllMapped(
    RegExp(r'\d'),
    (m) => String.fromCharCode(zero + int.parse(m[0]!)),
  );
  return '$localized $currency';
}
