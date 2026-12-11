import 'package:fleetora_driver/features/custody/tracking_input.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

/// DRIVER_API_V1 §10.2 on the phone (OD-233): the same rules as the server,
/// for usability only; the server checks again.
void main() {
  group('checkTrackingInput', () {
    test('a valid 10-digit number, with or without spaces and dashes', () {
      for (final raw in [
        '5448604107',
        '544 860 4107',
        '544-860-4107',
        ' 544 - 860 - 4107 ',
        '٥٤٤٨٦٠٤١٠٧',
      ]) {
        final check = checkTrackingInput(raw);
        expect(check.state, TrackingInputState.valid, reason: raw);
        expect(check.key, '5448604107', reason: raw);
        expect(check.digits, 10);
      }
    });

    test(
      'a wrong check digit, a transposition and a leading zero are invalid',
      () {
        for (final raw in ['5448604108', '4548604107', '0448604107']) {
          expect(
            checkTrackingInput(raw).state,
            TrackingInputState.invalid,
            reason: raw,
          );
        }
      },
    );

    test('too short is incomplete with the digit count; empty is empty', () {
      final short = checkTrackingInput('544 860');
      expect(short.state, TrackingInputState.incomplete);
      expect(short.digits, 6);
      expect(checkTrackingInput('   ').state, TrackingInputState.empty);
    });

    test('too long is invalid', () {
      expect(
        checkTrackingInput('54486041070').state,
        TrackingInputState.invalid,
      );
    });

    test(
      'legacy FL- numbers are valid, case-insensitive, separators ignored',
      () {
        for (final raw in ['FL-19F4', 'fl-19f4', 'FL 19F4', ' fl - 19 - f4 ']) {
          final check = checkTrackingInput(raw);
          expect(check.state, TrackingInputState.valid, reason: raw);
          expect(check.key, 'FL19F4', reason: raw);
          expect(check.legacy, isTrue);
        }
        expect(checkTrackingInput('FL-').state, TrackingInputState.incomplete);
        expect(checkTrackingInput('XL-19F4').state, TrackingInputState.invalid);
        expect(checkTrackingInput('FL_19F4').state, TrackingInputState.invalid);
      },
    );

    test('trackingKey folds a stored number the same way', () {
      expect(trackingKey('5448604107'), '5448604107');
      expect(trackingKey('FL-19f4'), 'FL19F4');
    });
  });

  group('TrackingNumberFormatter', () {
    const formatter = TrackingNumberFormatter();
    TextEditingValue type(String text, {int? caret}) =>
        formatter.formatEditUpdate(
          TextEditingValue.empty,
          TextEditingValue(
            text: text,
            selection: TextSelection.collapsed(offset: caret ?? text.length),
          ),
        );

    test('groups digits 3-3-4 as they are typed and caps them at 10', () {
      expect(type('544').text, '544');
      expect(type('5448').text, '544 8');
      expect(type('5448604').text, '544 860 4');
      expect(type('5448604107').text, '544 860 4107');
      expect(type('544860410799').text, '544 860 4107');
    });

    test('a pasted number with dashes or Arabic digits is grouped too', () {
      expect(type('544-860-4107').text, '544 860 4107');
      expect(type('٥٤٤٨٦٠٤١٠٧').text, '544 860 4107');
    });

    test('keeps the caret after the same digit', () {
      final value = type('5448604107', caret: 4);
      expect(value.text, '544 860 4107');
      expect(value.selection.baseOffset, 5);
    });

    test('legacy text is upper-cased and kept, never grouped', () {
      expect(type('fl-19f4').text, 'FL-19F4');
    });
  });
}
