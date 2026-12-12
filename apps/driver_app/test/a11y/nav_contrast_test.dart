import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';

import '../custody/receive_test.dart' show servePending;
import '../support/contrast_probe.dart';
import '../support/fakes.dart';
import '../support/history_fixtures.dart';

/// CI on Linux found the selected bottom-bar label at 1.43:1 under the text
/// contrast guideline (the label was shrunk to fit at 200% and its thin,
/// anti-aliased strokes lost to edge blends). With the real fonts loaded, so
/// glyphs rasterize as on a phone, every tab label in both states must pass
/// the guideline with a wide margin, never shrink and never be cut, in
/// Arabic and English, at 1.0, 1.3 and 2.0 text and at 360 and 411 dp.
void main() {
  setUpAll(loadRealFonts);

  for (final code in ['ar', 'en']) {
    for (final scale in [1.0, 1.3, 2.0]) {
      for (final width in [360.0, 411.0]) {
        testWidgets('$code, ${scale}x text, ${width.toInt()}dp: every tab '
            'label, selected and not, is crisp and well above 4.5:1', (
          tester,
        ) async {
          final semantics = tester.ensureSemantics();
          tester.platformDispatcher.textScaleFactorTestValue = scale;
          addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
          tester.view.physicalSize = Size(width * 3, 800 * 3);
          tester.view.devicePixelRatio = 3;
          addTearDown(tester.view.reset);
          final backend = FakeBackend();
          serveDriver(backend, tasks: const []);
          servePending(backend, const []);
          await pumpDriver(tester, backend, locale: Locale(code));
          final bar = find.byKey(const Key('shell.nav'));
          for (var selected = 0; selected < 4; selected++) {
            await tester.tap(find.byKey(Key('shell.nav.$selected')));
            await tester.pumpAndSettle();
            // The whole screen still meets the guideline.
            await expectLater(tester, meetsGuideline(textContrastGuideline));
            expect(tester.getSize(bar).height, greaterThanOrEqualTo(56));
            for (var tab = 0; tab < 4; tab++) {
              final item = find.byKey(Key('shell.nav.$tab'));
              final label = find.descendant(
                of: item,
                matching: find.byType(Text),
              );
              final ratio = await measuredContrast(tester, label);
              expect(
                ratio,
                greaterThan(7),
                reason: 'tab $tab (selected $selected): $ratio',
              );
              // Never shrunk, cut or outside its tab.
              final paragraph = tester.renderObject<RenderParagraph>(label);
              expect(paragraph.didExceedMaxLines, isFalse);
              expect(
                paragraph.getTransformTo(null).getMaxScaleOnAxis(),
                closeTo(1, 0.001),
              );
              final itemRect = tester.getRect(item);
              final labelRect = tester.getRect(label);
              expect(
                itemRect.contains(labelRect.topLeft) &&
                    itemRect.contains(labelRect.bottomRight - const Offset(1, 1)),
                isTrue,
                reason: 'tab $tab label inside its tab',
              );
            }
          }
          semantics.dispose();
        });
      }
    }
  }
}
