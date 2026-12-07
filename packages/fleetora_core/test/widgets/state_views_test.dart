import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/widget_harness.dart';

void main() {
  group('LoadingState', () {
    testWidgets('announces politely with its label', (tester) async {
      final semantics = tester.ensureSemantics();
      await pumpInApp(tester, const LoadingState(label: 'Loading tasks'));
      expect(
        tester.getSemantics(find.byKey(const Key('loadingState'))),
        isSemantics(label: 'Loading tasks', isLiveRegion: true),
      );
      expect(find.byType(CircularProgressIndicator), findsOneWidget);
      semantics.dispose();
    });

    testWidgets('shows no spinning animation under reduced motion', (
      tester,
    ) async {
      await pumpInApp(
        tester,
        const LoadingState(label: 'Loading tasks'),
        disableAnimations: true,
      );
      expect(find.byType(CircularProgressIndicator), findsNothing);
      expect(find.text('Loading tasks'), findsOneWidget);
      expect(tester.hasRunningAnimations, isFalse);
    });
  });

  group('EmptyState', () {
    testWidgets('title, hint and at most one action', (tester) async {
      var refreshed = 0;
      await pumpInApp(
        tester,
        EmptyState(
          title: 'No tasks',
          hint: 'New tasks appear here.',
          action: StateAction(label: 'Refresh', onPressed: () => refreshed++),
        ),
      );
      expect(find.text('No tasks'), findsOneWidget);
      expect(find.text('New tasks appear here.'), findsOneWidget);
      expect(find.byType(FleetoraButton), findsOneWidget);
      await tester.tap(find.text('Refresh'));
      expect(refreshed, 1);
    });

    testWidgets('has no error tone: it is never a failed fetch', (
      tester,
    ) async {
      await pumpInApp(tester, const EmptyState(title: 'No tasks'));
      final title = tester.widget<Text>(find.text('No tasks'));
      expect(title.style?.color, isNot(FleetoraColors.danger));
      expect(find.byIcon(Icons.error_outlined), findsNothing);
    });
  });

  group('ErrorState', () {
    testWidgets(
      'explains the failure as an alert and offers the given action',
      (tester) async {
        final semantics = tester.ensureSemantics();
        var retried = 0;
        await pumpInApp(
          tester,
          ErrorState(
            message:
                'Cannot reach the server. Check your connection and try again.',
            action: StateAction(label: 'Try again', onPressed: () => retried++),
          ),
        );
        expect(
          tester.getSemantics(find.byKey(const Key('errorState'))),
          isSemantics(isLiveRegion: true),
        );
        expect(find.byIcon(Icons.error_outlined), findsOneWidget);
        await tester.tap(find.text('Try again'));
        expect(retried, 1);
        semantics.dispose();
      },
    );

    testWidgets('without an action it offers no retry', (tester) async {
      await pumpInApp(tester, const ErrorState(message: 'Not found.'));
      expect(find.byType(FleetoraButton), findsNothing);
    });
  });

  for (final (name, direction, scale) in layoutVariants) {
    testWidgets('loading, empty and error lay out without overflow: $name', (
      tester,
    ) async {
      await pumpInApp(
        tester,
        Column(
          children: [
            const LoadingState(label: 'جارٍ تحميل المهام'),
            EmptyState(
              title: 'لا توجد مهام مُسندة إليك حاليًا',
              hint: 'ستظهر المهام الجديدة هنا عند إسنادها إليك.',
              action: StateAction(label: 'تحديث', onPressed: () {}),
            ),
            ErrorState(
              message:
                  'تعذّر الوصول إلى الخادم. تحقق من الاتصال وحاول مرة ثانية.',
              action: StateAction(label: 'إعادة المحاولة', onPressed: () {}),
            ),
          ],
        ),
        direction: direction,
        textScale: scale,
        width: 320,
      );
      await tester.pump();
      expect(tester.takeException(), isNull);
    });
  }
}
