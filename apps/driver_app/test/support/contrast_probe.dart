import 'dart:io';
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart' show FontLoader;
import 'package:flutter_test/flutter_test.dart';

/// The text contrast flutter_test's `textContrastGuideline` measures for the
/// [Text] found by [text]: the screen captured at one pixel per logical
/// pixel, the text's paint bounds inflated by 4, the mode of the colors
/// darker and lighter than the average lightness. Same algorithm, so a
/// margin can be asserted (not only pass or fail). [dumpTo] writes the
/// sampled crop as a PNG for review.
Future<double> measuredContrast(
  WidgetTester tester,
  Finder text, {
  String? dumpTo,
}) async {
  final renderView = tester.binding.renderViews.first;
  final layer = renderView.debugLayer! as OffsetLayer;
  final box = tester.renderObject<RenderBox>(text);
  final bounds = MatrixUtils.transformRect(
    box.getTransformTo(null),
    box.paintBounds.inflate(4),
  );
  late final ByteData bytes;
  late final int width;
  late final int height;
  await tester.runAsync(() async {
    final image = await layer.toImage(
      renderView.paintBounds,
      pixelRatio: 1 / renderView.flutterView.devicePixelRatio,
    );
    width = image.width;
    height = image.height;
    bytes = (await image.toByteData())!;
    if (dumpTo != null) {
      final crop = await _crop(image, bounds);
      final png = await crop.toByteData(format: ui.ImageByteFormat.png);
      await File(dumpTo).writeAsBytes(png!.buffer.asUint8List());
      crop.dispose();
    }
    image.dispose();
  });
  final r = bounds.intersect(
    Rect.fromLTWH(0, 0, width.toDouble(), height.toDouble()),
  );
  final counts = <int, int>{};
  for (var x = r.left.floor(); x < r.right.ceil(); x++) {
    for (var y = r.top.floor(); y < r.bottom.ceil(); y++) {
      final rgba = bytes.getUint32((y * width + x) * 4);
      counts.update(rgba, (c) => c + 1, ifAbsent: () => 1);
    }
  }
  final colors = {
    for (final MapEntry(key: rgba, value: n) in counts.entries)
      Color((rgba << 24) | (rgba >> 8) & 0xFFFFFFFF): n,
  };
  var total = 0.0;
  var count = 0;
  for (final MapEntry(key: color, value: n) in colors.entries) {
    total += HSLColor.fromColor(color).lightness * n;
    count += n;
  }
  final average = total / count;
  MapEntry<Color, int>? light;
  MapEntry<Color, int>? dark;
  for (final entry in colors.entries) {
    if (HSLColor.fromColor(entry.key).lightness <= average) {
      if (entry.value > (dark?.value ?? 0)) dark = entry;
    } else if (entry.value > (light?.value ?? 0)) {
      light = entry;
    }
  }
  final l = (light ?? dark)!.key;
  final d = (dark ?? light)!.key;
  return (l.computeLuminance() + 0.05) / (d.computeLuminance() + 0.05);
}

Future<ui.Image> _crop(ui.Image image, Rect rect) async {
  final recorder = ui.PictureRecorder();
  final canvas = Canvas(recorder);
  canvas.drawImageRect(
    image,
    rect,
    Rect.fromLTWH(0, 0, rect.width, rect.height),
    Paint(),
  );
  return recorder.endRecording().toImage(
    rect.width.ceil(),
    rect.height.ceil(),
  );
}

/// Loads the real Inter and Noto Sans Arabic files of fleetora_core (and the
/// Material icons) instead of the test font, so glyphs are anti-aliased as on
/// a phone and a contrast margin means something.
Future<void> loadRealFonts() async {
  final core = Directory('../../packages/fleetora_core/assets/fonts');
  for (final (family, prefix) in [
    ('packages/fleetora_core/Inter', 'Inter-'),
    ('packages/fleetora_core/NotoSansArabic', 'NotoSansArabic-'),
  ]) {
    final loader = FontLoader(family);
    for (final file in core.listSync().whereType<File>()) {
      final name = file.uri.pathSegments.last;
      if (name.startsWith(prefix) && name.endsWith('.ttf')) {
        loader.addFont(Future.value(ByteData.sublistView(file.readAsBytesSync())));
      }
    }
    await loader.load();
  }
}
