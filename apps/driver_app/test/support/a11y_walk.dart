import 'dart:ui' show Tristate;

import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';

/// The TalkBack walk of the accessibility tests (OD-165), shared by every
/// screen: every interactive node named and tappable, a header per screen,
/// nothing announced twice in a row, 48dp targets, labelled targets and
/// text contrast.

bool isInteractive(SemanticsData data) =>
    data.hasAction(SemanticsAction.tap) ||
    data.hasAction(SemanticsAction.longPress) ||
    data.flagsCollection.isTextField ||
    data.flagsCollection.isButton;

String semanticsName(SemanticsData data) =>
    [data.label, data.tooltip].where((s) => s.trim().isNotEmpty).join(' ');

/// The TalkBack walk of what is on screen now.
List<SemanticsData> walkSemantics(WidgetTester tester) => [
  for (final node in tester.semantics.simulatedAccessibilityTraversal())
    if (!node.isInvisible && !node.isMergedIntoParent) node.getSemanticsData(),
];

Future<void> expectAccessible(
  WidgetTester tester,
  String screen, {
  bool dialog = false,
}) async {
  final walk = walkSemantics(tester);
  if (const bool.fromEnvironment('A11Y_DUMP')) {
    for (final data in walk) {
      final name = semanticsName(data).replaceAll(RegExp(r'\s*\n\s*'), ' / ');
      debugPrint(
        'A11Y $screen | $name | '
        '${data.flagsCollection.toStrings().join(',')} | ${data.textDirection}',
      );
    }
  }
  final unnamed = [
    for (final data in walk)
      if (isInteractive(data) && semanticsName(data).trim().isEmpty)
        data.toString(),
  ];
  expect(unnamed, isEmpty, reason: '$screen: interactive nodes without a name');
  // A button TalkBack cannot activate (its tap hidden by a wrapper).
  final inert = [
    for (final data in walk)
      if (data.flagsCollection.isButton &&
          data.flagsCollection.isEnabled != Tristate.isFalse &&
          !data.hasAction(SemanticsAction.tap))
        semanticsName(data),
  ];
  expect(inert, isEmpty, reason: '$screen: buttons without a tap action');
  // A screen has a header; a dialog names its route instead (Android reads
  // the dialog's name when it opens).
  final namedRoute = find.semantics.byPredicate((node) {
    final flags = node.getSemanticsData().flagsCollection;
    return flags.scopesRoute && flags.namesRoute && node.label.isNotEmpty;
  });
  expect(
    walk.any((data) => data.flagsCollection.isHeader) ||
        (dialog && namedRoute.evaluate().isNotEmpty),
    isTrue,
    reason: '$screen: no header',
  );
  final repeated = [
    for (var i = 1; i < walk.length; i++)
      if (walk[i].label.isNotEmpty && walk[i].label == walk[i - 1].label)
        walk[i].label,
  ];
  expect(repeated, isEmpty, reason: '$screen: announced twice in a row');
  await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
  await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
  await expectLater(tester, meetsGuideline(textContrastGuideline));
}
