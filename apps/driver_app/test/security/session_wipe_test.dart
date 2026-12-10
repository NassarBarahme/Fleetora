import 'package:fleetora_core/fleetora_core.dart';
import 'package:fleetora_driver/core/session/driver_session.dart';
import 'package:fleetora_driver/features/location/sharing_controller.dart';
import 'package:fleetora_driver/features/profile/profile_page.dart';
import 'package:fleetora_driver/features/tasks/task_details_page.dart';
import 'package:fleetora_driver/features/tasks/task_summary.dart';
import 'package:fleetora_driver/features/tasks/tasks_list_controller.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import '../location/location_fakes.dart';
import '../support/fakes.dart';
import '../support/task_fixtures.dart';
import '../tasks/task_actions_test.dart' show detail;

/// OD-162: after a sign-out or a session ended by the server nothing of the
/// driver's data is left: no tokens, no task or parcel in memory, no
/// location sharing (its notification goes with the stream), sign-in shown.
void main() {
  late FakeBackend backend;
  late SharingHarness harness;
  late MemoryTokens tokens;

  Future<ProviderContainer> signedInSharingOnDetails(WidgetTester tester) async {
    backend = FakeBackend();
    harness = SharingHarness();
    SharingServer(backend).install();
    tokens = MemoryTokens(Tokens.fromJson(tokenPair('1')));
    backend
      ..on('GET /driver/auth/me', (_) => ok(me()))
      ..on('GET /driver/tasks', serveTasks([taskJson(7, recipientName: 'Rana Odeh')]))
      ..on('GET /driver/parcels/p-0007', (_) => ok({...detail('ASSIGNED'), 'recipientName': 'Rana Odeh'}))
      ..on('POST /driver/auth/logout', (_) => ok({'loggedOut': true}));
    final container = await pumpApp(
      tester,
      backend,
      tokens,
      overrides: [
        ...harness.overrides,
        // The real map needs a device.
        pinMapBuilderProvider.overrideWithValue((_, label) => Text(label)),
      ],
    );
    await tester.runAsync(() => container.read(sharingProvider.notifier).start());
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('task.p-0007')));
    await tester.pumpAndSettle();
    expect(find.text('Rana Odeh'), findsWidgets);
    expect(container.read(sharingProvider).sharing, isTrue);
    expect(harness.source.listening, isTrue);
    return container;
  }

  void expectWiped(WidgetTester tester, ProviderContainer container) {
    expect(tokens.value, isNull, reason: 'tokens removed from storage');
    expect(container.exists(tasksListProvider(null)), isFalse);
    expect(container.exists(parcelDetailProvider('p-0007')), isFalse);
    expect(container.exists(taskSummaryProvider), isFalse);
    expect(container.read(sharingProvider.notifier).holdsSession, isFalse);
    expect(harness.source.cancelled, isTrue, reason: 'stream and its notification stopped');
    expect(harness.timers.every((t) => !t.isActive), isTrue);
    expect(find.text('Driver sign in'), findsOneWidget);
    expect(find.text('Rana Odeh'), findsNothing);
    expect(find.textContaining('1000000007'), findsNothing);
  }

  testWidgets('sign-out wipes tokens, tasks, parcel and sharing', (tester) async {
    final container = await signedInSharingOnDetails(tester);
    final stops = backend.paths.where((p) => p.startsWith('DELETE /driver/location/sharing')).length;
    await tester.tap(find.text('Profile').hitTestable());
    await tester.pumpAndSettle();
    final logOut = find.widgetWithText(FleetoraButton, 'Log out');
    await tester.scrollUntilVisible(
      logOut,
      200,
      scrollable: find.descendant(of: find.byType(ProfilePage), matching: find.byType(Scrollable)).first,
    );
    await tester.ensureVisible(logOut);
    await tester.pumpAndSettle();
    await tester.tap(logOut.hitTestable());
    await tester.pumpAndSettle();
    expectWiped(tester, container);
    // Sharing was stopped on the server before the session ended.
    expect(backend.paths.where((p) => p.startsWith('DELETE /driver/location/sharing')).length, stops + 1);
  });

  testWidgets('a session ended by the server (401, refresh refused) wipes the same', (tester) async {
    final container = await signedInSharingOnDetails(tester);
    backend
      ..on('GET /driver/parcels/p-0007', (_) => refuse(401))
      ..on('POST /driver/auth/refresh', (_) => refuse(401));
    container.invalidate(parcelDetailProvider('p-0007'));
    await tester.pumpAndSettle();
    expect(find.text('Your session ended, please sign in again'), findsOneWidget);
    expectWiped(tester, container);
  });

  testWidgets('refresh refused as replaced (403 token mismatch) wipes the same', (tester) async {
    final container = await signedInSharingOnDetails(tester);
    backend
      ..on('GET /driver/parcels/p-0007', (_) => refuse(401))
      ..on('POST /driver/auth/refresh', (_) => refuse(403));
    container.invalidate(parcelDetailProvider('p-0007'));
    await tester.pumpAndSettle();
    expectWiped(tester, container);
  });

  testWidgets('offboarded: data and sharing are gone; only sign-out remains (OD-118)', (tester) async {
    final container = await signedInSharingOnDetails(tester);
    backend.on('GET /driver/auth/me', (_) => ok(me(offboarded: true)));
    await tester.runAsync(() => container.read(sessionProvider.notifier).refreshIdentity());
    await tester.pumpAndSettle();
    expect(find.text('Your account is no longer active'), findsOneWidget);
    expect(container.exists(tasksListProvider(null)), isFalse);
    expect(container.exists(parcelDetailProvider('p-0007')), isFalse);
    expect(container.read(sharingProvider.notifier).holdsSession, isFalse);
    expect(harness.source.cancelled, isTrue);
    expect(find.text('Rana Odeh'), findsNothing);
  });
}
