import 'package:flutter/widgets.dart' show StringCharacters;

/// What a delivery needs as proof (DRIVER_API_V1 §11.1, OD-235). An absent
/// or unknown value is [none]: the app behaves exactly as before.
enum ProofRequirement {
  none,
  recipientName,
  photo;

  bool get needsName => this != none;
  bool get needsPhoto => this == photo;
}

ProofRequirement proofRequirementOf(Object? wire) => switch (wire) {
  'RECIPIENT_NAME' => ProofRequirement.recipientName,
  'PHOTO' => ProofRequirement.photo,
  _ => ProofRequirement.none,
};

/// The server's limits for the recipient's name (OD-236).
const recipientNameMin = 2;
const recipientNameMax = 80;

enum NameCheck { ok, empty, tooShort, tooLong, invalid }

/// Letters of any script (Arabic, Latin…), combining marks (tashkeel),
/// spaces and the punctuation names use.
final _nameChars = RegExp(r"^[\p{L}\p{M}\s.'’\-]+$", unicode: true);
final _letter = RegExp(r'\p{L}', unicode: true);

/// The phone-side check of the name; the server checks the length again.
NameCheck checkRecipientName(String raw) {
  final name = raw.trim();
  if (name.isEmpty) return NameCheck.empty;
  final length = name.characters.length;
  if (length < recipientNameMin) return NameCheck.tooShort;
  if (length > recipientNameMax) return NameCheck.tooLong;
  if (!_nameChars.hasMatch(name) || !_letter.hasMatch(name)) {
    return NameCheck.invalid;
  }
  return NameCheck.ok;
}
