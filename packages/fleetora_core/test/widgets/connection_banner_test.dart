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
}
