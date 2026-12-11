import 'package:fleetora_driver/core/security/redact.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('OD-162 redact', () {
    test('tokens: JWTs, Bearer headers and token fields', () {
      const jwt =
          'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyLTEiLCJyb2xlIjoiRFJJVkVSIn0.c2lnbmF0dXJlLXZhbHVlLTEyMw';
      final out = redact(
        'Authorization: Bearer $jwt and {"accessToken":"$jwt","refreshToken":"abc.def.ghi"} raw $jwt',
      );
      expect(out, isNot(contains('eyJ')));
      expect(out, isNot(contains('abc.def.ghi')));
      expect(out, contains('Bearer [redacted]'));
    });

    test('phone numbers in E.164 and local forms', () {
      for (final phone in ['+970599123456', '+972521234567', '0599123456', '059 912 3456', '052-123-4567']) {
        expect(redact('call $phone now'), 'call [phone] now', reason: phone);
      }
    });

    test('coordinates, amounts with a currency and sensitive JSON fields', () {
      expect(redact('at 31.903812, 35.203411'), isNot(contains('31.9038')));
      expect(redact('lat=32.2227 lng=35.2621'), isNot(contains('35.2621')));
      for (final money in ['5.250 JOD', '12.50 ₪', 'ILS 117.00', '9,007,199,254,740,993 ₪']) {
        expect(redact('collect $money'), isNot(contains(RegExp(r'\d'))), reason: money);
      }
      final json = redact(
        '{"recipientName":"Rana Odeh","destination":"Hebron, Ein Sara","amountToCollect":"5.250","note":"gate 4","password":"Secret123","phone":"0599100202","trackingNumber":"1000000007"}',
      );
      for (final secret in ['Rana', 'Hebron', '5.250', 'gate 4', 'Secret123', '0599100202']) {
        expect(json, isNot(contains(secret)), reason: secret);
      }
      // Ids and tracking numbers help support and are not personal data.
      expect(json, contains('1000000007'));
    });

    test('query strings and e-mail addresses', () {
      final out = redact('GET https://api.example/driver/tasks?q=Rana&page=2 by rana@example.com');
      expect(out, contains('https://api.example/driver/tasks'));
      expect(out, isNot(contains('Rana')));
      expect(out, isNot(contains('rana@example.com')));
    });

    test('plain diagnostic text is unchanged', () {
      const text = 'RenderFlex overflowed by 35 pixels on the right (status 503, attempt 2).';
      expect(redact(text), text);
    });
  });

  group('OD-162 error log', () {
    final secret = StateError('token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln for +970599123456');

    test('release: one redacted line, no stack trace', () {
      final lines = <String>[];
      reportError(secret, StackTrace.current, release: true, sink: lines.add);
      expect(lines, hasLength(1));
      expect(lines.single, startsWith('Fleetora error: StateError'));
      expect(lines.single, isNot(contains('eyJ')));
      expect(lines.single, isNot(contains('970599')));
      expect(lines.single, isNot(contains('redact_test.dart')));
    });

    test('debug: redacted message and stack', () {
      final lines = <String>[];
      reportError(secret, StackTrace.current, release: false, sink: lines.add);
      final all = lines.join('\n');
      expect(all, isNot(contains('eyJ')));
      expect(all, isNot(contains('970599')));
      expect(all, contains('redact_test.dart'));
    });
  });
}
