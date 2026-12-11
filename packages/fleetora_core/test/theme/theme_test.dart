import 'dart:io';

import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

const focusRing = BorderSide(color: Color(0xff3273b5), width: 2);

void main() {
  test(
    'OD-22 tokens: navy structure, amber primary with navy ink, no teal',
    () {
      final theme = FleetoraTheme.light();
      final scheme = theme.colorScheme;
      expect(FleetoraColors.navy, const Color(0xff0b1f33));
      expect(FleetoraColors.amber, const Color(0xfff5a524));
      expect(scheme.primary, FleetoraColors.amber);
      expect(scheme.onPrimary, FleetoraColors.navy);
      expect(scheme.secondary, FleetoraColors.navy);
      expect(scheme.error, const Color(0xffb42332));
      expect(theme.scaffoldBackgroundColor, const Color(0xfff5f7fa));
      expect(theme.appBarTheme.backgroundColor, FleetoraColors.navy);
      expect(theme.appBarTheme.foregroundColor, Colors.white);
      final palette = [
        scheme.primary,
        scheme.secondary,
        scheme.surface,
        scheme.onSurface,
        theme.scaffoldBackgroundColor,
      ];
      expect(palette, isNot(contains(const Color(0xff0f9f95))));
      expect(palette, isNot(contains(const Color(0xff0b817a))));
    },
  );

  group('OD-126 typography', () {
    test('English uses bundled Inter, Arabic uses bundled Noto Sans Arabic, '
        'each falling back to the other', () {
      final en = FleetoraTheme.light(languageCode: 'en').textTheme.bodyMedium!;
      final ar = FleetoraTheme.light(languageCode: 'ar').textTheme.bodyMedium!;
      expect(en.fontFamily, 'packages/fleetora_core/Inter');
      expect(en.fontFamilyFallback, ['packages/fleetora_core/NotoSansArabic']);
      expect(ar.fontFamily, 'packages/fleetora_core/NotoSansArabic');
      expect(ar.fontFamilyFallback, ['packages/fleetora_core/Inter']);
    });

    for (final language in ['en', 'ar']) {
      test('$language: sizes from 12/14/16/18/20/24 only, weights 400–700', () {
        final styles = _styles(
          FleetoraTheme.light(languageCode: language).textTheme,
        );
        expect(styles, hasLength(15));
        for (final style in styles) {
          expect([
            12.0,
            14.0,
            16.0,
            18.0,
            20.0,
            24.0,
          ], contains(style.fontSize));
          // 0.7.0: two weights only, regular and semibold.
          expect([
            FontWeight.w400,
            FontWeight.w600,
          ], contains(style.fontWeight));
          expect(style.height, greaterThanOrEqualTo(1.4));
        }
      });
    }

    test('Arabic paragraphs use a 1.7–1.8 line height', () {
      final text = FleetoraTheme.light(languageCode: 'ar').textTheme;
      for (final style in [
        text.bodyLarge!,
        text.bodyMedium!,
        text.bodySmall!,
      ]) {
        expect(style.height, inInclusiveRange(1.7, 1.8));
      }
    });

    test('the role scale: 24 headline, 20 page title, 18 dialog title, 16 '
        'section title and inputs, 14 body and buttons, 12 metadata', () {
      final text = FleetoraTheme.light().textTheme;
      expect(text.headlineSmall!.fontSize, 24);
      expect(text.titleLarge!.fontSize, 20);
      expect(text.titleMedium!.fontSize, 18);
      expect(text.titleSmall!.fontSize, 16);
      expect(text.bodyLarge!.fontSize, 16);
      expect(text.bodyMedium!.fontSize, 14);
      expect(text.labelLarge!.fontSize, 14);
      expect(text.bodySmall!.fontSize, 12);
      expect(text.labelMedium!.fontWeight, FontWeight.w600);
    });

    test('cards: radius 12 (rounded-xl), a 1px token border and no shadow', () {
      final card = FleetoraTheme.light().cardTheme;
      final shape = card.shape! as RoundedRectangleBorder;
      expect(shape.borderRadius, BorderRadius.circular(FleetoraRadius.card));
      expect(FleetoraRadius.card, 12);
      expect(shape.side, const BorderSide(color: FleetoraColors.border));
      expect(card.elevation, 0);
    });

    test('DRIVER_BACKLOG 22 (0.9.0): both families ship exactly the two '
        'weights the type scale uses, with their OFL licenses', () {
      final pubspec = File('pubspec.yaml').readAsStringSync();
      final fontFiles = {
        for (final file in Directory('assets/fonts').listSync())
          if (file.path.endsWith('.ttf')) file.uri.pathSegments.last,
      };
      final declared = RegExp(r'asset: assets/fonts/(\S+\.ttf)')
          .allMatches(pubspec)
          .map((m) => m.group(1))
          .toSet();
      final expected = {
        for (final family in ['Inter', 'NotoSansArabic'])
          for (final weight in ['Regular', 'SemiBold']) '$family-$weight.ttf',
      };
      expect(declared, expected);
      expect(fontFiles, expected, reason: 'no unused font file ships');
      expect(RegExp(r'weight: (\d+)').allMatches(pubspec).map((m) => m.group(1)).toSet(), {'400', '600'});
      for (final family in ['Inter', 'NotoSansArabic']) {
        expect(pubspec, contains('- family: $family'));
        final license = File('assets/fonts/$family-OFL.txt').readAsStringSync();
        expect(license, contains('SIL Open Font License, Version 1.1'));
      }
    });
  });

  group('OD-127 geometry and controls', () {
    test('every themed button keeps a 48dp touch target and a visible 2px '
        '#3273B5 focus ring', () {
      final theme = FleetoraTheme.light();
      final styles = {
        'filled': theme.filledButtonTheme.style!,
        'outlined': theme.outlinedButtonTheme.style!,
        'text': theme.textButtonTheme.style!,
        'elevated': theme.elevatedButtonTheme.style!,
        'icon': theme.iconButtonTheme.style!,
      };
      styles.forEach((name, style) {
        final size = style.minimumSize!.resolve({})!;
        expect(size.width, greaterThanOrEqualTo(48), reason: name);
        expect(size.height, greaterThanOrEqualTo(48), reason: name);
        expect(
          style.side!.resolve({WidgetState.focused}),
          focusRing,
          reason: name,
        );
      });
      expect(theme.inputDecorationTheme.focusedBorder!.borderSide, focusRing);
    });

    testWidgets('primary action text stays navy on amber in every state', (
      tester,
    ) async {
      final style = FleetoraTheme.light().filledButtonTheme.style!;
      for (final states in [
        <WidgetState>{},
        {WidgetState.pressed},
        {WidgetState.hovered},
        {WidgetState.focused},
      ]) {
        expect(style.foregroundColor!.resolve(states), FleetoraColors.navy);
      }
      expect(style.backgroundColor!.resolve({}), FleetoraColors.amber);
      expect(
        style.backgroundColor!.resolve({WidgetState.pressed}),
        const Color(0xffe08e0b),
      );
    });

    test('elevated buttons are the web default secondary: filled #F5F7FA, '
        'navy text, no border', () {
      final style = FleetoraTheme.light().elevatedButtonTheme.style!;
      expect(style.backgroundColor!.resolve({}), const Color(0xfff5f7fa));
      expect(style.foregroundColor!.resolve({}), FleetoraColors.navy);
      expect(style.side!.resolve({}), BorderSide.none);
      expect(style.elevation!.resolve({}), 0);
    });

    test('amber is used only for the primary action and the active navigation '
        'indicator', () {
      final theme = FleetoraTheme.light();
      final nav = theme.navigationBarTheme;
      expect(nav.indicatorColor, FleetoraColors.amber);
      expect(
        nav.iconTheme!.resolve({WidgetState.selected})!.color,
        FleetoraColors.navy,
      );
      expect(nav.iconTheme!.resolve({})!.color, FleetoraColors.navyMuted);
      for (final style in [
        theme.outlinedButtonTheme.style!,
        theme.textButtonTheme.style!,
        theme.elevatedButtonTheme.style!,
      ]) {
        expect(style.backgroundColor?.resolve({}), isNot(FleetoraColors.amber));
        expect(style.foregroundColor?.resolve({}), isNot(FleetoraColors.amber));
      }
    });

    testWidgets('motion is 180ms and zero when the platform asks for reduced '
        'motion', (tester) async {
      expect(FleetoraMotion.standard, const Duration(milliseconds: 180));
      late Duration normal, reduced;
      await tester.pumpWidget(
        Builder(
          builder: (context) {
            normal = FleetoraMotion.of(context);
            return MediaQuery(
              data: const MediaQueryData(disableAnimations: true),
              child: Builder(
                builder: (context) {
                  reduced = FleetoraMotion.of(context);
                  return const SizedBox();
                },
              ),
            );
          },
        ),
      );
      expect(normal, const Duration(milliseconds: 180));
      expect(reduced, Duration.zero);
    });
  });
}

List<TextStyle> _styles(TextTheme t) => [
  t.displayLarge!,
  t.displayMedium!,
  t.displaySmall!,
  t.headlineLarge!,
  t.headlineMedium!,
  t.headlineSmall!,
  t.titleLarge!,
  t.titleMedium!,
  t.titleSmall!,
  t.bodyLarge!,
  t.bodyMedium!,
  t.bodySmall!,
  t.labelLarge!,
  t.labelMedium!,
  t.labelSmall!,
];
