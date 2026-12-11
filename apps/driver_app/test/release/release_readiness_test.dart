import 'dart:convert';
import 'dart:io';

import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

/// Android release readiness (OD-222..OD-225), checked on the source files
/// like the other Android settings (OD-162): no XML package, plain parsing.
String _code(String path) => File(path)
    .readAsStringSync()
    .replaceAll(RegExp(r'/\*.*?\*/', dotAll: true), '')
    .replaceAll(RegExp(r'(?<!:)//[^\n]*'), '')
    .replaceAll(RegExp('<!--.*?-->', dotAll: true), '');

String? _string(String path, String name) => RegExp(
  '<string name="$name"[^>]*>([^<]*)</string>',
).firstMatch(_code(path))?.group(1);

String? _color(String path, String name) => RegExp(
  '<color name="$name">#([0-9A-Fa-f]{6,8})</color>',
).firstMatch(_code(path))?.group(1);

String _hex(Color color) =>
    (color.toARGB32() & 0xFFFFFF).toRadixString(16).padLeft(6, '0').toUpperCase();

const _gradle = 'android/app/build.gradle.kts';
const _res = 'android/app/src';

void main() {
  group('OD-222 flavors', () {
    test('dev, staging and prod; prod keeps the store id, the others install '
        'side by side', () {
      final gradle = _code(_gradle);
      expect(gradle, contains('namespace = "com.fleetora.driver"'));
      expect(gradle, contains('applicationId = "com.fleetora.driver"'));
      expect(gradle, contains('flavorDimensions += "environment"'));
      String flavor(String name) {
        final match = RegExp(
          'create\\("$name"\\)\\s*\\{([^}]*)\\}',
        ).firstMatch(gradle);
        expect(match, isNotNull, reason: name);
        return match!.group(1)!;
      }

      expect(flavor('dev'), contains('applicationIdSuffix = ".dev"'));
      expect(flavor('staging'), contains('applicationIdSuffix = ".staging"'));
      expect(flavor('prod'), isNot(contains('applicationIdSuffix')));
      for (final name in ['dev', 'staging', 'prod']) {
        expect(flavor(name), contains('dimension = "environment"'));
        // A suffix on the version name would break the update gate (semver).
        expect(flavor(name), isNot(contains('versionNameSuffix')));
      }
    });

    test('every flavor has its own launcher label in English and Arabic', () {
      expect(
        _code('$_res/main/AndroidManifest.xml'),
        contains('android:label="@string/app_name"'),
      );
      const expected = {
        'main': ('Fleetora Driver', 'فليتورا سائق'),
        'staging': ('Fleetora Driver (Staging)', 'فليتورا سائق (تجريبي)'),
        'dev': ('Fleetora Driver (Dev)', 'فليتورا سائق (تطوير)'),
      };
      expected.forEach((set, labels) {
        expect(_string('$_res/$set/res/values/strings.xml', 'app_name'), labels.$1, reason: set);
        expect(_string('$_res/$set/res/values-ar/strings.xml', 'app_name'), labels.$2, reason: set);
      });
      // prod uses main's labels: no prod resource set overrides them.
      expect(Directory('$_res/prod/res').existsSync(), isFalse);
    });

    test('config examples carry key names only; real files stay out of Git', () {
      for (final flavor in ['dev', 'staging', 'prod']) {
        final json =
            jsonDecode(File('config/$flavor.example.json').readAsStringSync())
                as Map<String, Object?>;
        expect(json.keys.toSet(), {'API_BASE_URL', 'DRIVER_TASKS_SOURCE'}, reason: flavor);
        expect(json['DRIVER_TASKS_SOURCE'], 'api', reason: flavor);
        final url = json['API_BASE_URL']! as String;
        if (flavor == 'dev') {
          // The emulator's alias for this computer; debug-only cleartext.
          expect(url, 'http://10.0.2.2:3001');
        } else {
          // No real URL was given: never invent one.
          expect(url, isEmpty, reason: flavor);
        }
      }
      final ignored = File('.gitignore').readAsLinesSync().map((l) => l.trim());
      for (final flavor in ['dev', 'staging', 'prod']) {
        expect(ignored, contains('config/$flavor.json'));
      }
    });
  });

  group('OD-223 versioning', () {
    test('pubspec: semver name and a build number that CI replaces', () {
      final version = RegExp(
        r'^version:\s*(\S+)$',
        multiLine: true,
      ).firstMatch(File('pubspec.yaml').readAsStringSync())!.group(1)!;
      expect(version, matches(RegExp(r'^\d+\.\d+\.\d+\+\d+$')));
      final gradle = _code(_gradle);
      expect(gradle, contains('versionCode = flutter.versionCode'));
      expect(gradle, contains('versionName = flutter.versionName'));
    });
  });

  group('OD-224 brand assets', () {
    const colors = '$_res/main/res/values/colors.xml';

    test('icon and splash colors are the core tokens', () {
      expect(_color(colors, 'fleetora_navy'), _hex(FleetoraColors.navy));
      expect(_color(colors, 'fleetora_amber'), _hex(FleetoraColors.amber));
      expect(_color(colors, 'fleetora_background'), _hex(FleetoraColors.background));
    });

    test('adaptive icon: navy background, amber pin, monochrome layer', () {
      final adaptive = _code('$_res/main/res/mipmap-anydpi-v26/ic_launcher.xml');
      expect(adaptive, contains('<background android:drawable="@color/fleetora_navy" />'));
      expect(adaptive, contains('<foreground android:drawable="@drawable/ic_launcher_foreground" />'));
      expect(adaptive, contains('<monochrome android:drawable="@drawable/ic_launcher_monochrome" />'));
      expect(
        _code('$_res/main/res/drawable/ic_launcher_foreground.xml'),
        contains('android:fillColor="@color/fleetora_amber"'),
      );
      expect(File('$_res/main/res/drawable/ic_launcher_monochrome.xml').existsSync(), isTrue);
      for (final density in ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi']) {
        final png = File('$_res/main/res/mipmap-$density/ic_launcher.png').readAsBytesSync();
        expect(png.sublist(1, 4), 'PNG'.codeUnits, reason: density);
      }
    });

    test('splash: navy with the pin on Android 12+, and before it', () {
      for (final night in ['', '-night']) {
        final v31 = _code('$_res/main/res/values$night-v31/styles.xml');
        expect(v31, contains('<item name="android:windowSplashScreenBackground">@color/fleetora_navy</item>'), reason: night);
        expect(v31, contains('<item name="android:windowSplashScreenAnimatedIcon">@drawable/ic_launcher_foreground</item>'), reason: night);
        final styles = _code('$_res/main/res/values$night/styles.xml');
        expect(styles, contains('<item name="android:windowBackground">@drawable/launch_background</item>'), reason: night);
        expect(styles, contains('<item name="android:windowBackground">@color/fleetora_background</item>'), reason: night);
      }
      final launch = _code('$_res/main/res/drawable/launch_background.xml');
      expect(launch, contains('<item android:drawable="@color/fleetora_navy" />'));
      expect(launch, contains('android:drawable="@drawable/ic_launcher_foreground"'));
      expect(File('$_res/main/res/drawable-v21/launch_background.xml').existsSync(), isFalse);
    });
  });

  group('OD-225 shrinking and signing', () {
    test('release shrinks code and resources with the app keep rules; '
        'profile does not (it would strip the plugin libraries)', () {
      final gradle = _code(_gradle);
      final release = RegExp(r'release\s*\{([^}]*)\}').firstMatch(gradle)!.group(1)!;
      expect(release, contains('isMinifyEnabled = true'));
      expect(release, contains('isShrinkResources = true'));
      expect(release, contains('"proguard-rules.pro"'));
      expect(gradle, isNot(contains('getByName("profile")')));
      expect(File('android/app/proguard-rules.pro').existsSync(), isTrue);
    });

    test('release keeps refusing to build without the private signing file', () {
      final gradle = _code(_gradle);
      expect(gradle, contains('providers.environmentVariable("FLEETORA_ANDROID_KEY_PROPERTIES")'));
      expect(gradle, contains('Set FLEETORA_ANDROID_KEY_PROPERTIES to a protected release signing file outside Git.'));
      expect(gradle, isNot(contains('signingConfigs.getByName("debug")')));
    });

    test('key.properties.example has the key names and fake values only; the '
        'real file and keystores are ignored', () {
      final example = File('android/key.properties.example').readAsStringSync();
      for (final key in ['storeFile', 'storePassword', 'keyAlias', 'keyPassword']) {
        expect(RegExp('^$key=EXAMPLE', multiLine: true).hasMatch(example), isTrue, reason: key);
      }
      final ignored = File('android/.gitignore').readAsLinesSync();
      for (final pattern in ['key.properties', '**/*.keystore', '**/*.jks']) {
        expect(ignored, contains(pattern));
      }
    });
  });
}
