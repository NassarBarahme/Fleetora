import 'package:flutter/services.dart';

/// Spaces and every dash form, ignored in a tracking number (DRIVER_API_V1
/// §10.2): the driver may type or paste `544 860 4107` or `544-860-4107`.
final _separators = RegExp(r'[\s\-‐-―]');
final _digitsOnly = RegExp(r'^[0-9]+$');
final _legacy = RegExp(r'^FL[A-Z0-9]{1,40}$');

/// Arabic-Indic and Persian digits as Latin digits.
String latinDigits(String value) => value.replaceAllMapped(RegExp('[٠-٩۰-۹]'), (
  m,
) {
  final unit = m[0]!.codeUnitAt(0);
  return String.fromCharCode(0x30 + unit - (unit <= 0x0669 ? 0x0660 : 0x06F0));
});

/// A stored or typed number folded for comparison: Latin digits, no spaces
/// or dashes, upper case (`FL-19f4` → `FL19F4`).
String trackingKey(String value) =>
    latinDigits(value).replaceAll(_separators, '').toUpperCase();

/// The OD-27 Luhn check over a string of digits.
bool _luhn(String digits) {
  var sum = 0;
  for (var i = 0; i < digits.length; i++) {
    var n = digits.codeUnitAt(digits.length - 1 - i) - 0x30;
    if (i.isOdd) n *= 2;
    sum += n > 9 ? n - 9 : n;
  }
  return sum % 10 == 0;
}

enum TrackingInputState { empty, incomplete, invalid, valid }

/// What the receive field holds right now (OD-233).
class TrackingInputCheck {
  const TrackingInputCheck(
    this.state, {
    this.key = '',
    this.digits = 0,
    this.legacy = false,
  });
  final TrackingInputState state;

  /// [trackingKey] of the input: what is sent, compared and de-duplicated.
  final String key;

  /// Digits typed so far (the 10-digit form only).
  final int digits;

  /// A legacy `FL-` reference (OD-168).
  final bool legacy;
}

/// The phone-side check of DRIVER_API_V1 §10.2, for usability only: 10
/// digits, a first digit 1–9 and the Luhn check digit (OD-27), or a legacy
/// `FL-` reference. The server checks every number again.
TrackingInputCheck checkTrackingInput(String raw) {
  final key = trackingKey(raw);
  if (key.isEmpty) return const TrackingInputCheck(TrackingInputState.empty);
  if (_digitsOnly.hasMatch(key)) {
    if (key.length < 10) {
      return TrackingInputCheck(
        TrackingInputState.incomplete,
        key: key,
        digits: key.length,
      );
    }
    final valid = key.length == 10 && key[0] != '0' && _luhn(key);
    return TrackingInputCheck(
      valid ? TrackingInputState.valid : TrackingInputState.invalid,
      key: key,
      digits: key.length,
    );
  }
  if (key == 'F' || key == 'FL') {
    return TrackingInputCheck(
      TrackingInputState.incomplete,
      key: key,
      legacy: true,
    );
  }
  return TrackingInputCheck(
    _legacy.hasMatch(key)
        ? TrackingInputState.valid
        : TrackingInputState.invalid,
    key: key,
    legacy: key.startsWith('FL'),
  );
}

/// Groups the 10-digit form 3-3-4 while it is typed or pasted (OD-27
/// display), at most 10 digits, the caret kept after the same digit. Text
/// that is not only digits (a legacy `FL-` number) is upper-cased and kept.
class TrackingNumberFormatter extends TextInputFormatter {
  const TrackingNumberFormatter();

  static const maxLegacyLength = 48;

  @override
  TextEditingValue formatEditUpdate(
    TextEditingValue oldValue,
    TextEditingValue newValue,
  ) {
    final text = latinDigits(newValue.text);
    final compact = text.replaceAll(_separators, '');
    if (compact.isEmpty || !_digitsOnly.hasMatch(compact)) {
      final upper = text.toUpperCase();
      final kept = upper.length > maxLegacyLength
          ? upper.substring(0, maxLegacyLength)
          : upper;
      final caret = newValue.selection.baseOffset.clamp(0, kept.length);
      return TextEditingValue(
        text: kept,
        selection: TextSelection.collapsed(offset: caret),
      );
    }
    final digits = compact.length > 10 ? compact.substring(0, 10) : compact;
    final grouped = groupTrackingDigits(digits);
    // Digits before the caret in the new text, then the same digit's place.
    final caretIn = newValue.selection.baseOffset.clamp(0, text.length);
    final before = text
        .substring(0, caretIn)
        .replaceAll(_separators, '')
        .length
        .clamp(0, digits.length);
    var offset = 0;
    var seen = 0;
    while (offset < grouped.length && seen < before) {
      if (grouped[offset] != ' ') seen++;
      offset++;
    }
    return TextEditingValue(
      text: grouped,
      selection: TextSelection.collapsed(offset: offset),
    );
  }
}

/// `5448604107` → `544 860 4107`; shorter input is grouped as far as it goes.
String groupTrackingDigits(String digits) {
  final out = StringBuffer();
  for (var i = 0; i < digits.length; i++) {
    if (i == 3 || i == 6) out.write(' ');
    out.write(digits[i]);
  }
  return out.toString();
}
