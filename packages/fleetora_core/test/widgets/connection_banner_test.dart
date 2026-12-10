import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/widget_harness.dart';

const labels = ConnectionBannerLabels(
  offline: 'No connection. Showing the last loaded data.',
  syncing: 'Reconnecting…',
);

void main() {
  testWidgets('renders nothing while online', (tester) async {
    await pumpInApp(
      tester,
      const ConnectionBanner(status: SyncStatus.online, labels: labels),
    );
    expect(find.byType(Icon), findsNothing);
    expect(find.textContaining('connection'), findsNothing);
  });

  testWidgets('offline: warning tone, icon plus text, polite live region', (
    tester,
  ) async {
    final semantics = tester.ensureSemantics();
    await pumpInApp(
      tester,
      const ConnectionBanner(status: SyncStatus.offline, labels: labels),
    );
    expect(find.text(labels.offline), findsOneWidget);
    expect(find.byIcon(Icons.cloud_off_outlined), findsOneWidget);
    final text = tester.widget<Text>(find.text(labels.offline));
    expect(text.style?.color, FleetoraColors.warning.foreground);
    expect(
      tester.getSemantics(find.byKey(const Key('connectionBanner'))),
      isSemantics(isLiveRegion: true),
    );
    semantics.dispose();
  });

  testWidgets('syncing: info tone', (tester) async {
    await pumpInApp(
      tester,
      const ConnectionBanner(status: SyncStatus.syncing, labels: labels),
    );
    expect(
      tester.widget<Text>(find.text(labels.syncing)).style?.color,
      FleetoraColors.info.foreground,
    );
    expect(find.byIcon(Icons.sync_outlined), findsOneWidget);
  });

  for (final (name, direction, scale) in layoutVariants) {
    testWidgets('no overflow: $name', (tester) async {
      await pumpInApp(
        tester,
        const ConnectionBanner(
          status: SyncStatus.offline,
          labels: ConnectionBannerLabels(
            offline: 'لا يوجد اتصال. تُعرض آخر بيانات تم تحميلها.',
            syncing: 'جارٍ إعادة الاتصال…',
          ),
        ),
        direction: direction,
        textScale: scale,
        width: 320,
      );
      expect(tester.takeException(), isNull);
    });
  }

  group('retry action (0.6.0, optional)', () {
    const withRetry = ConnectionBannerLabels(
      offline: 'No connection.',
      syncing: 'Reconnecting…',
      retry: 'Try again',
    );

    testWidgets('offline with onRetry shows a 48dp Retry that calls back', (
      tester,
    ) async {
      var retried = 0;
      await pumpInApp(
        tester,
        ConnectionBanner(
          status: SyncStatus.offline,
          labels: withRetry,
          onRetry: () => retried++,
        ),
      );
      final retry = find.widgetWithText(TextButton, 'Try again');
      expect(retry, findsOneWidget);
      expect(tester.getSize(retry).height, greaterThanOrEqualTo(48));
      await tester.tap(retry);
      expect(retried, 1);
    });

    testWidgets('no Retry without onRetry or its label (existing callers)', (
      tester,
    ) async {
      await pumpInApp(
        tester,
        const ConnectionBanner(status: SyncStatus.offline, labels: withRetry),
      );
      expect(find.byType(TextButton), findsNothing);
      await pumpInApp(
        tester,
        ConnectionBanner(
          status: SyncStatus.offline,
          labels: labels,
          onRetry: () {},
        ),
      );
      expect(find.byType(TextButton), findsNothing);
    });

    testWidgets('online renders nothing even with onRetry', (tester) async {
      await pumpInApp(
        tester,
        ConnectionBanner(
          status: SyncStatus.online,
          labels: withRetry,
          onRetry: () {},
        ),
      );
      expect(find.byType(TextButton), findsNothing);
      expect(find.text('No connection.'), findsNothing);
    });

    for (final direction in TextDirection.values) {
      testWidgets('no overflow with Retry at 130% text, ${direction.name}', (
        tester,
      ) async {
        await pumpInApp(
          tester,
          ConnectionBanner(
            status: SyncStatus.offline,
            labels: const ConnectionBannerLabels(
              offline: 'لا يوجد اتصال بالإنترنت. ما تراه هو آخر ما تم تحميله.',
              syncing: 'جارٍ إعادة الاتصال…',
              retry: 'إعادة المحاولة',
            ),
            onRetry: () {},
          ),
          direction: direction,
          textScale: 1.3,
          width: 320,
        );
        expect(tester.takeException(), isNull);
      });
    }
  });
}
