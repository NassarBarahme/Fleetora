import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('release requires HTTPS and URL rejects credentials/query/fragment', () {
    for (final url in [
      'http://api.example.com',
      'https://a:b@api.example.com',
      'https://api.example.com?token=x',
      'https://api.example.com#x',
      '',
      'ftp://api.example.com',
    ]) {
      expect(() => AppConfig(url, release: true), throwsFormatException);
    }
    expect(
      AppConfig('http://10.0.2.2:3001', release: false).apiBaseUrl,
      'http://10.0.2.2:3001',
    );
    expect(
      AppConfig('https://api.example.com/', release: true).apiBaseUrl,
      'https://api.example.com',
    );
  });
}
