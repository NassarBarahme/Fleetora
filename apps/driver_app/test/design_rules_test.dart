import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

/// DESIGN_SYSTEM_MOBILE.md rules checked on the source: translations (parity
/// and the OD-125 glossary), no hard-coded colors, one icon set (OD-130).
Map<String, Map<String, String>> translations() {
  final files = [
    File('l10n/translations.json'),
    ...Directory('lib/features')
        .listSync(recursive: true)
        .whereType<File>()
        .where((f) => f.path.endsWith('translations.json')),
  ];
  final all = <String, Map<String, String>>{};
  for (final file in files) {
    final json = jsonDecode(file.readAsStringSync()) as Map<String, dynamic>;
    json.forEach((key, value) {
      expect(all.containsKey(key), isFalse, reason: 'duplicate key $key');
      all[key] = (value as Map<String, dynamic>).cast<String, String>();
    });
  }
  return all;
}

Iterable<File> sources() => Directory('lib')
    .listSync(recursive: true)
    .whereType<File>()
    .where((f) => f.path.endsWith('.dart') && !f.path.contains('generated'));

Set<String> arbKeys(String locale) {
  final arb = jsonDecode(
    File('lib/l10n/app_$locale.arb').readAsStringSync(),
  ) as Map<String, dynamic>;
  return RegExp(r'(?:select, |\} )([A-Za-z][A-Za-z0-9_]*)\{')
      .allMatches(arb['text'] as String)
      .map((m) => m.group(1)!)
      .where((key) => key != 'other')
      .toSet();
}

void main() {
  test('every key has non-empty Arabic and English text', () {
    translations().forEach((key, value) {
      expect(value['ar'], isNotEmpty, reason: '$key ar');
      expect(value['en'], isNotEmpty, reason: '$key en');
    });
  });

  test(
    'the generated Arabic and English ARB hold the same keys as the sources',
    () {
      final keys = translations().keys.toSet();
      expect(arbKeys('ar'), keys);
      expect(arbKeys('en'), keys);
    },
  );

  test('every literal tr() key used in lib exists', () {
    final keys = translations().keys.toSet();
    final used = <String>{};
    for (final file in sources()) {
      used.addAll(
        RegExp(r"""tr\(\s*'([A-Za-z][A-Za-z0-9_]*)'""")
            .allMatches(file.readAsStringSync())
            .map((m) => m.group(1)!),
      );
    }
    expect(used, isNotEmpty);
    expect(used.difference(keys), isEmpty);
    for (final status in ['ASSIGNED', 'OUT_FOR_DELIVERY', 'FAILED_DELIVERY']) {
      expect(keys, contains('status_$status'));
    }
    for (final priority in ['HIGH', 'URGENT']) {
      expect(keys, contains('priority_$priority'));
    }
  });

  test('OD-125: the web glossary words win', () {
    final t = translations();
    const glossary = {
      'status_ASSIGNED': ('مسند إلى سائق', 'Assigned to driver'),
      'status_OUT_FOR_DELIVERY': ('قيد التوصيل', 'Out for delivery'),
      'status_FAILED_DELIVERY': ('تعذر التسليم', 'Delivery failed'),
      'priority_HIGH': ('عالية', 'High'),
      'priority_URGENT': ('عاجلة', 'Urgent'),
      'login_phone': ('رقم الهاتف', 'Phone number'),
      'profile_phone': ('رقم الهاتف', 'Phone number'),
      'login_password': ('كلمة المرور', 'Password'),
      'login_submit': ('تسجيل الدخول', 'Sign in'),
      'retry': ('إعادة المحاولة', 'Try again'),
      'refresh': ('تحديث', 'Refresh'),
      'signOut': ('تسجيل الخروج', 'Log out'),
      'tasks_cod': ('التحصيل', 'COD'),
      'tasks_tracking': ('رقم التتبع', 'Tracking number'),
    };
    glossary.forEach((key, words) {
      expect(t[key]?['ar'], words.$1, reason: key);
      expect(t[key]?['en'], words.$2, reason: key);
    });
    for (final value in t.values) {
      expect(value['ar'], isNot(contains('جوال')), reason: value['ar']);
      expect(value['ar'], isNot(contains('فشل التوصيل')), reason: value['ar']);
      expect(value['en'], isNot(contains('Sign out')), reason: value['en']);
    }
  });

  test('no hard-coded colors: only FleetoraColors tokens and the theme', () {
    final literal = RegExp(
      r'Color\(0x|Color\.fromARGB|Color\.fromRGBO|(?<![A-Za-z])Colors\.',
    );
    for (final file in sources()) {
      final lines = file.readAsLinesSync();
      for (var i = 0; i < lines.length; i++) {
        expect(
          literal.hasMatch(lines[i]),
          isFalse,
          reason: '${file.path}:${i + 1}',
        );
      }
    }
  });

  test('one icon family: Material outlined, except the filled icon of the '
      'selected bottom-bar item (owner redesign task)', () {
    final icon = RegExp(r'Icons\.([a-z0-9_]+)');
    const selectedNavIcons = {'home', 'assignment', 'history', 'person'};
    for (final file in sources()) {
      final shell = file.path
          .replaceAll('\\', '/')
          .endsWith('lib/app/driver_shell.dart');
      for (final match in icon.allMatches(file.readAsStringSync())) {
        final name = match.group(1)!;
        if (shell && selectedNavIcons.contains(name)) continue;
        expect(name, endsWith('_outlined'), reason: file.path);
      }
    }
  });

  test('OD-126: fonts come from fleetora_core; the app bundles none', () {
    final pubspec = File('pubspec.yaml').readAsStringSync();
    expect(pubspec, isNot(contains('fonts:')));
    expect(Directory('assets/fonts').existsSync(), isFalse);
  });
}
