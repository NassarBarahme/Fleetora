import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

/// Pumps [child] in the Fleetora theme with a direction, text scale and width.
Future<void> pumpInApp(
  WidgetTester tester,
  Widget child, {
  TextDirection direction = TextDirection.ltr,
  double textScale = 1,
  double width = 360,
  bool disableAnimations = false,
}) async {
  tester.view.physicalSize = Size(width * 3, 2400);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    MaterialApp(
      theme: FleetoraTheme.light(
        languageCode: direction == TextDirection.rtl ? 'ar' : 'en',
      ),
      builder: (context, app) => MediaQuery(
        data: MediaQuery.of(context).copyWith(
          textScaler: TextScaler.linear(textScale),
          disableAnimations: disableAnimations,
        ),
        child: Directionality(textDirection: direction, child: app!),
      ),
      home: Scaffold(body: SingleChildScrollView(child: child)),
    ),
  );
}

/// The layout variants every new component is checked in: LTR, RTL, and 200%
/// text at a narrow width.
const layoutVariants = <(String, TextDirection, double)>[
  ('LTR', TextDirection.ltr, 1),
  ('RTL', TextDirection.rtl, 1),
  ('LTR 200% text', TextDirection.ltr, 2),
  ('RTL 200% text', TextDirection.rtl, 2),
];
