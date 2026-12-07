import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

/// OD-130: one icon set, Material outlined, across the package.
void main() {
  test('package widgets use Material outlined icons only', () {
    final icon = RegExp(r'Icons\.([a-z0-9_]+)');
    for (final file in Directory(
      'lib',
    ).listSync(recursive: true).whereType<File>()) {
      if (!file.path.endsWith('.dart')) continue;
      for (final match in icon.allMatches(file.readAsStringSync())) {
        expect(match.group(1), endsWith('_outlined'), reason: file.path);
      }
    }
  });
}
