import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('money (decided: server decimal strings only, no client math)', () {
    test('ILS shows ₪ after the amount, whole amounts without .00', () {
      expect(formatMoney('25.00', 'ILS'), '25 ₪');
      expect(formatMoney('25', 'ILS'), '25 ₪');
      expect(formatMoney('12.50', 'ILS'), '12.50 ₪');
      expect(formatMoney('12.5', 'ILS'), '12.50 ₪');
      expect(formatMoney('0.05', 'ILS'), '0.05 ₪');
      expect(formatMoney('0.00', 'ILS'), '0 ₪');
      expect(formatMoney('1234567.80', 'ILS'), '1,234,567.80 ₪');
      expect(formatMoney('-1234.00', 'ILS'), '-1,234 ₪');
    });

    test('other currencies show the ISO code with their own precision', () {
      expect(formatMoney('5.250', 'JOD'), '5.250 JOD');
      expect(formatMoney('0.005', 'JOD'), '0.005 JOD');
      expect(formatMoney('5.000', 'JOD'), '5 JOD');
      expect(formatMoney('1000000.125', 'JOD'), '1,000,000.125 JOD');
      expect(formatMoney('19.90', 'USD'), '19.90 USD');
      expect(formatMoney('7.00', 'EUR'), '7 EUR');
    });

    test(
      'digits are exactly the server digits (no float), Latin in every locale',
      () {
        expect(
          formatMoney('9007199254740993.12', 'ILS'),
          '9,007,199,254,740,993.12 ₪',
        );
        expect(formatMoney('1234.50', 'ILS'), isNot(contains('١')));
      },
    );

    test(
      'rejects malformed decimals, excess precision and unknown currencies',
      () {
        for (final (amount, currency) in [
          ('', 'ILS'),
          ('NaN', 'ILS'),
          ('1e3', 'ILS'),
          ('1,000.00', 'ILS'),
          (' 1.00', 'ILS'),
          ('1.', 'ILS'),
          ('.5', 'ILS'),
          ('+1.00', 'ILS'),
          ('0.30000000000000004', 'ILS'),
          ('1.2345', 'JOD'),
          ('1.00', 'GBP'),
        ]) {
          expect(
            () => formatMoney(amount, currency),
            throwsFormatException,
            reason: '$amount $currency',
          );
        }
      },
    );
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

  group('OD-21 dates in Asia/Hebron (decided), not the device zone', () {
    test(
      'dd/MM/yyyy with Latin digits and a 12-hour clock in both languages',
      () {
        final instant = DateTime.utc(2026, 11, 28, 11, 5); // 13:05 Hebron (+2)
        expect(formatDate(instant, 'en'), '28/11/2026');
        expect(formatDate(instant, 'ar'), '28/11/2026');
        expect(formatTime(instant, 'en'), '1:05 PM');
        expect(formatTime(instant, 'ar'), '1:05 م');
        expect(formatDateTime(instant, 'en'), '28/11/2026, 1:05 PM');
        expect(formatDateTime(instant, 'ar'), '28/11/2026, 1:05 م');
      },
    );

    test('23:30 UTC is already the next Hebron day', () {
      // Winter (+2): 23:30 UTC on 14 Jan = 01:30 on 15 Jan in Hebron.
      expect(
        formatIsoDateTime('2026-01-14T23:30:00Z', 'en'),
        '15/01/2026, 1:30 AM',
      );
      // Midnight boundary: 22:00 UTC = 00:00 Hebron (12:00 AM / ص).
      expect(
        formatIsoDateTime('2026-01-14T22:00:00Z', 'en'),
        '15/01/2026, 12:00 AM',
      );
      expect(
        formatIsoDateTime('2026-01-14T22:00:00Z', 'ar'),
        '15/01/2026, 12:00 ص',
      );
      expect(
        formatIsoDateTime('2026-01-14T21:59:00Z', 'en'),
        '14/01/2026, 11:59 PM',
      );
      // Summer (+3): 21:00 UTC = 00:00 Hebron; 23:30 UTC = 02:30.
      expect(
        formatIsoDateTime('2026-07-14T21:00:00Z', 'en'),
        '15/07/2026, 12:00 AM',
      );
      expect(
        formatIsoDateTime('2026-07-14T23:30:00Z', 'ar'),
        '15/07/2026, 2:30 ص',
      );
    });

    test('Palestine DST transitions (tz 2026: 28 Mar +2→+3, 24 Oct +3→+2)', () {
      expect(
        formatIsoDateTime('2026-03-27T23:30:00Z', 'en'),
        '28/03/2026, 1:30 AM',
      );
      expect(
        formatIsoDateTime('2026-03-28T00:30:00Z', 'en'),
        '28/03/2026, 3:30 AM',
      );
      expect(
        formatIsoDateTime('2026-10-23T22:30:00Z', 'en'),
        '24/10/2026, 1:30 AM',
      );
      expect(
        formatIsoDateTime('2026-10-23T23:30:00Z', 'en'),
        '24/10/2026, 1:30 AM',
      );
      expect(
        formatIsoDateTime('2026-10-24T00:30:00Z', 'en'),
        '24/10/2026, 2:30 AM',
      );
    });

    test('0.8.0 businessDateOf: Hebron midnight and DST, not the device', () {
      // 23:30 and 00:30 local in winter (UTC+2).
      expect(businessDateOf(DateTime.utc(2026, 12, 1, 21, 30)), '2026-12-01');
      expect(businessDateOf(DateTime.utc(2026, 12, 1, 22, 30)), '2026-12-02');
      // Summer (UTC+3): 21:30Z is already the next day.
      expect(businessDateOf(DateTime.utc(2026, 7, 14, 21, 30)), '2026-07-15');
      // The DST change days themselves.
      expect(businessDateOf(DateTime.utc(2026, 3, 27, 21, 59)), '2026-03-27');
      expect(businessDateOf(DateTime.utc(2026, 3, 27, 22, 0)), '2026-03-28');
      expect(businessDateOf(DateTime.utc(2026, 10, 23, 20, 59)), '2026-10-23');
      expect(businessDateOf(DateTime.utc(2026, 10, 23, 21, 0)), '2026-10-24');
      final instant = DateTime.utc(2026, 1, 14, 23, 30);
      expect(businessDateOf(instant.toLocal()), businessDateOf(instant));
    });

    test('0.8.0 addCalendarDays: calendar arithmetic across months and DST', () {
      expect(addCalendarDays('2026-12-11', -6), '2026-12-05');
      expect(addCalendarDays('2026-03-01', -1), '2026-02-28');
      expect(addCalendarDays('2026-03-28', 1), '2026-03-29');
      expect(addCalendarDays('2026-12-31', 1), '2027-01-01');
      expect(() => addCalendarDays('11/12/2026', 1), throwsFormatException);
    });

    test('the same instant formats identically whatever its DateTime zone', () {
      final utc = DateTime.utc(2026, 1, 14, 23, 30);
      expect(formatDateTime(utc.toLocal(), 'en'), formatDateTime(utc, 'en'));
      expect(
        formatIsoDateTime('2026-01-15T01:30:00+02:00', 'en'),
        formatIsoDateTime('2026-01-14T23:30:00Z', 'en'),
      );
    });

    test(
      'calendar-only dates never shift; missing or invalid values show —',
      () {
        expect(formatIsoDate('2026-01-15', 'en'), '15/01/2026');
        expect(formatIsoDate('2026-02-30', 'en'), '—');
        expect(formatIsoDate('2026-01-14T23:30:00Z', 'ar'), '15/01/2026');
        expect(formatIsoDateTime('not a date', 'en'), '—');
        expect(formatIsoDateTime(null, 'ar'), '—');
        expect(formatIsoDateTime('2026-01-15', 'en'), '—');
      },
    );
  });

  test('OD-27 groups numeric tracking text without changing legacy references (ported)', () {
    expect(trackingNumberText('4827391055'), '482 739 1055');
    expect(trackingNumberText('FL-ABC'), 'FL-ABC');
    expect(trackingNumberText('1234'), '1234');
  });
}
