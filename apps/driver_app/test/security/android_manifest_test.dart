import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

/// OD-162: the Android security settings are checked on the source files, so
/// a later change that weakens them fails CI (no XML package: plain parsing).
/// The file without XML comments: only declarations count.
String read(String path) =>
    File(path)
        .readAsStringSync()
        .replaceAll(RegExp('<!--.*?-->', dotAll: true), '');

Iterable<String> tags(String xml, String name) => RegExp(
  '<$name\\b[^>]*>',
  dotAll: true,
).allMatches(xml).map((m) => m.group(0)!);

String? attr(String tag, String name) =>
    RegExp('$name="([^"]*)"').firstMatch(tag)?.group(1);

void main() {
  const main = 'android/app/src/main/AndroidManifest.xml';
  const debug = 'android/app/src/debug/AndroidManifest.xml';
  const profile = 'android/app/src/profile/AndroidManifest.xml';

  test(
    'main: no backup, extraction rules, no cleartext, network security config',
    () {
      final application = tags(read(main), 'application').single;
      expect(attr(application, 'android:allowBackup'), 'false');
      expect(attr(application, 'android:usesCleartextTraffic'), 'false');
      expect(
        attr(application, 'android:dataExtractionRules'),
        '@xml/data_extraction_rules',
      );
      expect(
        attr(application, 'android:networkSecurityConfig'),
        '@xml/network_security_config',
      );
    },
  );

  test('main: only the launcher activity is exported; the profile receiver is removed', () {
    final xml = read(main);
    final exported = [
      for (final kind in ['activity', 'service', 'receiver', 'provider'])
        for (final tag in tags(xml, kind))
          if (attr(tag, 'android:exported') == 'true' &&
              attr(tag, 'tools:node') != 'remove')
            attr(tag, 'android:name'),
    ];
    expect(exported, ['.MainActivity']);
    final removed = tags(
      xml,
      'receiver',
    ).where((t) => attr(t, 'tools:node') == 'remove');
    expect(removed.map((t) => attr(t, 'android:name')), [
      'androidx.profileinstaller.ProfileInstallReceiver',
    ]);
  });

  test('main: exactly the needed permissions, never background location', () {
    final permissions = {
      for (final tag in tags(read(main), 'uses-permission'))
        if (attr(tag, 'tools:node') != 'remove') attr(tag, 'android:name'),
    };
    expect(permissions, {
      'android.permission.INTERNET',
      'android.permission.ACCESS_COARSE_LOCATION',
      'android.permission.ACCESS_FINE_LOCATION',
      'android.permission.FOREGROUND_SERVICE',
      'android.permission.FOREGROUND_SERVICE_LOCATION',
      'android.permission.POST_NOTIFICATIONS',
      // OD-237: the in-app camera for the delivery photo.
      'android.permission.CAMERA',
    });
    for (final file in [main, debug, profile]) {
      expect(
        read(file),
        isNot(contains('ACCESS_BACKGROUND_LOCATION')),
        reason: file,
      );
    }
  });

  test('OD-237: the camera plugin\'s audio and old storage permissions are removed; the camera is not required', () {
    final xml = read(main);
    final removed = {
      for (final tag in tags(xml, 'uses-permission'))
        if (attr(tag, 'tools:node') == 'remove') attr(tag, 'android:name'),
    };
    expect(removed, containsAll(['android.permission.RECORD_AUDIO', 'android.permission.WRITE_EXTERNAL_STORAGE', 'android.permission.READ_EXTERNAL_STORAGE']));
    final camera = tags(xml, 'uses-feature').where((t) => attr(t, 'android:name') == 'android.hardware.camera').toList();
    expect(camera, hasLength(1));
    expect(attr(camera.single, 'android:required'), 'false');
    final features = tags(xml, 'uses-feature')
        .where((t) => attr(t, 'android:name') == 'android.hardware.camera.any')
        .toList();
    expect(features, hasLength(1));
    expect(attr(features.single, 'android:required'), 'false');
    expect(attr(features.single, 'tools:node'), 'replace');
    expect(xml, isNot(contains('READ_MEDIA_IMAGES')));
  });

  test(
    'OD-225: the unused Wi-Fi state permission from MapLibre is removed',
    () {
      final removed = {
        for (final tag in tags(read(main), 'uses-permission'))
          if (attr(tag, 'tools:node') == 'remove') attr(tag, 'android:name'),
      };
      expect(removed, containsAll({'android.permission.ACCESS_WIFI_STATE'}));
      // The Wi-Fi lock is the only path that would use it; it stays off.
      final source = File('lib/features/location/location_source.dart')
          .readAsStringSync();
      expect(source, contains('enableWifiLock: false'));
    },
  );

  test('backup and device transfer exclude every app data domain', () {
    final rules = read(
      'android/app/src/main/res/xml/data_extraction_rules.xml',
    );
    for (final section in ['cloud-backup', 'device-transfer']) {
      final body = RegExp(
        '<$section>(.*?)</$section>',
        dotAll: true,
      ).firstMatch(rules)?.group(1);
      expect(body, isNotNull, reason: section);
      final excluded = {
        for (final tag in tags(body!, 'exclude')) attr(tag, 'domain'),
      };
      expect(
        excluded,
        containsAll(['root', 'file', 'database', 'sharedpref', 'external']),
        reason: section,
      );
      expect(tags(body, 'include'), isEmpty, reason: section);
    }
  });

  test('release network config refuses cleartext everywhere', () {
    final config = read(
      'android/app/src/main/res/xml/network_security_config.xml',
    );
    expect(
      attr(tags(config, 'base-config').single, 'cleartextTrafficPermitted'),
      'false',
    );
    expect(tags(config, 'domain-config'), isEmpty);
    expect(config, isNot(contains('cleartextTrafficPermitted="true"')));
    expect(config, isNot(contains('user')), reason: 'no user-installed CAs');
  });

  test('debug alone allows cleartext, and only to the local machine', () {
    for (final application in tags(read(debug), 'application')) {
      expect(attr(application, 'android:usesCleartextTraffic'), isNot('true'));
    }
    expect(read(debug), isNot(contains('usesCleartextTraffic="true"')));
    final config = read(
      'android/app/src/debug/res/xml/network_security_config.xml',
    );
    expect(
      attr(tags(config, 'base-config').single, 'cleartextTrafficPermitted'),
      'false',
    );
    final local = tags(config, 'domain-config').single;
    expect(attr(local, 'cleartextTrafficPermitted'), 'true');
    final domains = RegExp(r'<domain[^>]*>([^<]+)</domain>')
        .allMatches(config)
        .map((m) => m.group(1)!.trim())
        .toSet();
    expect(domains, {'127.0.0.1', '10.0.2.2', 'localhost'});
    expect(
      File('android/app/src/profile/res/xml/network_security_config.xml')
          .existsSync(),
      isFalse,
    );
    expect(read(profile), isNot(contains('Cleartext')));
  });
}
