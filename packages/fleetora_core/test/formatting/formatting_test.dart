import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';

void main() {
  setUpAll(() async {
    await initializeDateFormatting('en');
    await initializeDateFormatting('ar');
  });

  group('money (server decimal strings, no client arithmetic)', () {
    test('ported cases', () {
      expect(
        exactMoney('9007199254740993.120', 'USD', 'en'),
        '9,007,199,254,740,993.120 USD',
      );
      expect(exactMoney('-1234.005', 'JOD', 'en'), '-1,234.005 JOD');
      expect(exactMoney('0.00', 'ILS', 'en'), '0.00 ILS');
      expect(exactMoney('1234.50', 'ILS', 'ar'), '١٬٢٣٤٫٥٠ ILS');
      expect(() => exactMoney('NaN', 'USD', 'en'), throwsFormatException);
    });

    test('ILS keeps two and JOD keeps three server decimals exactly', () {
      expect(exactMoney('20.00', 'ILS', 'en'), '20.00 ILS');
      expect(exactMoney('0.10', 'ILS', 'en'), '0.10 ILS');
      expect(exactMoney('12.345', 'JOD', 'en'), '12.345 JOD');
      expect(exactMoney('1000000.000', 'JOD', 'en'), '1,000,000.000 JOD');
      expect(exactMoney('0.005', 'JOD', 'ar'), '٠٫٠٠٥ JOD');
      // A value float would round (0.1 + 0.2) stays exactly as sent.
      expect(
        exactMoney('0.30000000000000004', 'ILS', 'en'),
        '0.30000000000000004 ILS',
      );
    });

    test('rejects non-decimal strings instead of guessing', () {
      for (final bad in ['', '1e3', '1,000.00', ' 1.00', '1.', '.5', '+1.00']) {
        expect(
          () => exactMoney(bad, 'ILS', 'en'),
          throwsFormatException,
          reason: bad,
        );
      }
    });
  });

  group('phones', () {
    test('OD-28 input normalization (ported)', () {
      expect(normalizeMobilePhone('0599100202'), '+970599100202');
      expect(normalizeMobilePhone('0569100202'), '+970569100202');
      expect(normalizeMobilePhone('0521234567'), '+972521234567');
      expect(normalizeMobilePhone('00970 599-100-202'), '+970599100202');
      expect(normalizeMobilePhone('+972521234567'), '+972521234567');
      expect(normalizeMobilePhone('12345'), isNull);
      expect(normalizeMobilePhone('0599100202x'), isNull);
    });

    test('OD-40 national grouped display, others unchanged', () {
      expect(formatPhoneDisplay('+970599100202'), '059 910 0202');
      expect(formatPhoneDisplay('+972521234567'), '052 123 4567');
      expect(formatPhoneDisplay('+97022334455'), '02 233 4455');
      expect(formatPhoneDisplay('0595607282'), '059 560 7282');
      expect(formatPhoneDisplay('+962791234567'), '+962791234567');
      expect(formatPhoneDisplay(null), '—');
      expect(formatPhoneDisplay(''), '—');
    });
  });

  group('OD-21 dates', () {
    final instant = DateTime.utc(2026, 11, 28, 13, 5);
    test('dd/MM/yyyy with Latin digits in both languages', () {
      expect(formatDate(instant, 'en', toLocal: false), '28/11/2026');
      expect(formatDate(instant, 'ar', toLocal: false), '28/11/2026');
    });
    test('12-hour clock with AM/PM or ص/م', () {
      expect(formatTime(instant, 'en', toLocal: false), '1:05 PM');
      expect(formatTime(instant, 'ar', toLocal: false), '1:05 م');
      expect(
        formatTime(DateTime.utc(2026, 1, 1, 0, 7), 'ar', toLocal: false),
        '12:07 ص',
      );
      expect(
        formatTime(DateTime.utc(2026, 1, 1, 12), 'en', toLocal: false),
        '12:00 PM',
      );
    });
    test('date-time and wire parsing', () {
      expect(
        formatDateTime(instant, 'en', toLocal: false),
        '28/11/2026, 1:05 PM',
      );
      expect(
        formatDateTime(instant, 'ar', toLocal: false),
        '28/11/2026, 1:05 م',
      );
      expect(
        formatIsoDateTime('2026-11-28T13:05:00.000Z', 'en', toLocal: false),
        '28/11/2026, 1:05 PM',
      );
      expect(formatIsoDateTime('not a date', 'en'), '—');
      expect(formatIsoDateTime(null, 'ar'), '—');
    });
  });

  test('OD-27 groups numeric tracking text without changing legacy references (ported)', () {
    expect(trackingNumberText('4827391055'), '482 739 1055');
    expect(trackingNumberText('FL-ABC'), 'FL-ABC');
    expect(trackingNumberText('1234'), '1234');
  });
}
