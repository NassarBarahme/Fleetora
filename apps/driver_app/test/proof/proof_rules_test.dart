import 'package:fleetora_driver/features/proof/proof_rules.dart';
import 'package:flutter_test/flutter_test.dart';

/// OD-235/OD-236 on the phone.
void main() {
  test('proofRequirementOf: the three values; absent or unknown is none', () {
    expect(proofRequirementOf('PHOTO'), ProofRequirement.photo);
    expect(
      proofRequirementOf('RECIPIENT_NAME'),
      ProofRequirement.recipientName,
    );
    for (final wire in [null, 'NONE', 'SIGNATURE', 'photo', 3]) {
      expect(proofRequirementOf(wire), ProofRequirement.none, reason: '$wire');
    }
    expect(ProofRequirement.photo.needsName, isTrue);
    expect(ProofRequirement.recipientName.needsPhoto, isFalse);
    expect(ProofRequirement.none.needsName, isFalse);
  });

  test('names: Arabic and Latin, trimmed, 2..80, letters with the usual punctuation', () {
    for (final ok in [
      'سارة',
      '  سارة أحمد  ',
      'Sara',
      "O'Neil",
      'Jean-Luc M.',
      'مُحَمَّد',
      'سارة Smith',
      'أب',
    ]) {
      expect(checkRecipientName(ok), NameCheck.ok, reason: ok);
    }
    expect(checkRecipientName(''), NameCheck.empty);
    expect(checkRecipientName('    '), NameCheck.empty);
    expect(checkRecipientName(' س '), NameCheck.tooShort);
    expect(checkRecipientName('a' * 80), NameCheck.ok);
    expect(checkRecipientName('a' * 81), NameCheck.tooLong);
    for (final bad in ['12', 'Sara 2', '<b>', 'سارة@', '---', 'a\u0000b']) {
      expect(checkRecipientName(bad), NameCheck.invalid, reason: bad);
    }
  });
}
