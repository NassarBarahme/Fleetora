import 'package:fleetora_core/fleetora_core.dart';
import 'package:fleetora_driver/features/profile/profile_page.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

/// Profile → Log out → confirm in the dialog (OD-166: sign-out is confirmed
/// first). [confirm] false cancels instead.
Future<void> signOutFromProfile(
  WidgetTester tester, {
  bool confirm = true,
  String label = 'Log out',
  String cancel = 'Cancel',
}) async {
  final button = find.byKey(const Key('profile.signOut'));
  if (button.evaluate().isEmpty) {
    await tester.tap(find.byKey(const Key('shell.nav.3')));
    await tester.pumpAndSettle();
  }
  // The Profile list builds lazily: scroll until the button exists.
  await tester.scrollUntilVisible(
    button,
    200,
    scrollable: find
        .descendant(
          of: find.byType(ProfilePage),
          matching: find.byType(Scrollable),
        )
        .first,
  );
  await tester.pumpAndSettle();
  await tester.tap(button);
  await tester.pumpAndSettle();
  final dialog = find.byType(AlertDialog);
  await tester.tap(
    find.descendant(
      of: dialog,
      matching: find.widgetWithText(FleetoraButton, confirm ? label : cancel),
    ),
  );
  await tester.pumpAndSettle();
}

/// Opens the Tasks tab (Home is the first tab).
Future<void> openTasksTab(WidgetTester tester) async {
  if (find
      .byKey(const Key('tasks.searchToggle'))
      .hitTestable()
      .evaluate()
      .isNotEmpty) {
    return;
  }
  await tester.tap(find.byKey(const Key('shell.nav.1')));
  await tester.pumpAndSettle();
}

/// Opens the full-screen Tasks search from the Tasks header.
Future<void> openSearch(WidgetTester tester) async {
  if (find.byKey(const Key('tasks.search')).evaluate().isNotEmpty) return;
  await openTasksTab(tester);
  await tester.tap(find.byKey(const Key('tasks.searchToggle')));
  await tester.pumpAndSettle();
}

/// Pull to refresh on the screen's vertical list (the headers have no
/// Refresh button; owner redesign task).
Future<void> pullToRefresh(WidgetTester tester) async {
  final list = find
      .byWidgetPredicate(
        (w) => w is Scrollable && w.axisDirection == AxisDirection.down,
      )
      .hitTestable()
      .first;
  await tester.fling(list, const Offset(0, 400), 1000);
  await tester.pumpAndSettle();
}
