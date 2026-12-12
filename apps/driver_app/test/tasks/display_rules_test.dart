import 'package:fleetora_driver/core/whatsapp.dart';
import 'package:fleetora_driver/features/home/greeting.dart';
import 'package:fleetora_driver/features/tasks/tracking_number_text.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('shortTrackingNumber (rows and cards)', () {
    test('a 10-digit number is grouped 3-3-4 and never shortened', () {
      expect(shortTrackingNumber('5448604107'), '544 860 4107');
    });
    test('a legacy FL- number keeps its first 7 and last 4 characters', () {
      const legacy = 'FL-D614F9A1B2C3D4E5F60718293A4B5C6D';
      expect(shortTrackingNumber(legacy), 'FL-D614…5C6D');
    });
    test('a short legacy number stays whole', () {
      expect(shortTrackingNumber('FL-12345678'), 'FL-12345678');
    });
  });

  group('whatsAppUri (wa.me)', () {
    final table = <String, String?>{
      '+970599123456': 'https://wa.me/970599123456',
      '0599123456': 'https://wa.me/970599123456',
      '0569 123 456': 'https://wa.me/970569123456',
      '+972599123456': 'https://wa.me/970599123456',
      '00970599123456': 'https://wa.me/970599123456',
      '٠٥٩٩١٢٣٤٥٦': 'https://wa.me/970599123456',
      '+972521234567': 'https://wa.me/972521234567',
      '0541234567': 'https://wa.me/972541234567',
      '058-123-4567': 'https://wa.me/972581234567',
      '+970221234567': null, // landline
      '022345678': null, // landline
      '0571234567': null, // not a mobile prefix
      '+12025550123': null, // not local
      '0599': null,
      '': null,
    };
    for (final MapEntry(key: input, value: expected) in table.entries) {
      test('"$input" → ${expected ?? 'hidden'}', () {
        expect(whatsAppUri(input)?.toString(), expected);
      });
    }
    test('no phone hides the button', () => expect(whatsAppUri(null), isNull));
  });

  group('greeting by the Hebron hour', () {
    test('morning until 12:00, then evening', () {
      // Asia/Hebron is UTC+2 in winter.
      expect(greetingKey(DateTime.utc(2026, 12, 8, 4)), 'home_greetingMorning');
      expect(
        greetingKey(DateTime.utc(2026, 12, 8, 9, 59)),
        'home_greetingMorning',
      );
      expect(
        greetingKey(DateTime.utc(2026, 12, 8, 10)),
        'home_greetingEvening',
      );
      expect(
        greetingKey(DateTime.utc(2026, 12, 8, 20)),
        'home_greetingEvening',
      );
    });
  });
}
