import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

/// OD-163: FLAG_SECURE on the app window in every non-debug build (release
/// and profile) and never in debug. Checked on the source files like the
/// other Android settings (OD-162): no package, no platform channel.
///
/// Flutter's profile build type starts as a copy of debug, so it is
/// debuggable and `BuildConfig.DEBUG` is true there; the activity therefore
/// decides on the build type's name, which the Gradle file must generate.
String _code(String path) =>
    File(path)
        .readAsStringSync()
        .replaceAll(RegExp(r'/\*.*?\*/', dotAll: true), '')
        .replaceAll(RegExp(r'//[^\n]*'), '');

void main() {
  const activity =
      'android/app/src/main/kotlin/com/fleetora/driver/MainActivity.kt';
  const gradle = 'android/app/build.gradle.kts';

  test('MainActivity secures the window unless the build type is debug', () {
    final code = _code(activity);
    expect(code, contains('override fun onCreate('));
    expect(
      RegExp(
        r'if\s*\(\s*BuildConfig\.BUILD_TYPE\s*!=\s*"debug"\s*\)\s*\{\s*'
        r'window\.setFlags\(\s*WindowManager\.LayoutParams\.FLAG_SECURE\s*,\s*'
        r'WindowManager\.LayoutParams\.FLAG_SECURE\s*,?\s*\)',
      ).hasMatch(code),
      isTrue,
      reason: 'FLAG_SECURE must be set for release and profile only',
    );
    // Set before the Flutter view is created, so no frame is ever shown
    // without it.
    expect(
      code.indexOf('FLAG_SECURE'),
      lessThan(code.indexOf('super.onCreate(')),
    );
    expect(code, isNot(contains('clearFlags')));
    expect(code, isNot(contains('BuildConfig.DEBUG')));
  });

  test('the app module generates BuildConfig for the activity', () {
    expect(
      RegExp(r'buildFeatures\s*\{[^}]*buildConfig\s*=\s*true')
          .hasMatch(_code(gradle)),
      isTrue,
    );
  });
}
