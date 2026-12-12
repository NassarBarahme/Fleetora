import 'dart:async';

import 'package:dio/dio.dart' show ResponseBody;

import 'package:fleetora_core/fleetora_core.dart';
import 'package:fleetora_driver/features/history/data/history.dart';
import 'package:fleetora_driver/features/history/history_dates.dart';
import 'package:fleetora_driver/features/tasks/task_summary.dart'
    show FilterTab;
import 'package:fleetora_driver/features/search/search_scaffold.dart'
    show searchDebounce;
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/a11y_walk.dart';
import '../support/fakes.dart';
import '../support/history_fixtures.dart';
import '../support/task_fixtures.dart';

List<Call> historyReads(FakeBackend backend) => [
  for (final c in backend.calls)
    if (c.path == '/driver/tasks/history') c,
];

Finder entry(String id) => find.byKey(ValueKey('history.$id'));

final _vertical = find.byWidgetPredicate(
  (w) => w is Scrollable && w.axisDirection == AxisDirection.down,
);

/// A tall phone, so a whole page of entries is built at once.
void tall(WidgetTester tester) {
  tester.view.physicalSize = const Size(1080, 6000);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
}

/// Pull-to-refresh on the History tab.
Future<void> refresh(WidgetTester tester) async {
  unawaited(
    tester
        .state<RefreshIndicatorState>(find.byType(RefreshIndicator).last)
        .show(),
  );
  await tester.pumpAndSettle();
}

/// The range chip at the end of the title row opens the range sheet.
Future<void> pickRange(WidgetTester tester, String name) async {
  await tester.tap(find.byKey(const Key('history.range')));
  await tester.pumpAndSettle();
  await tester.tap(find.byKey(Key('history.range.$name')));
  await tester.pumpAndSettle();
}

Future<void> tapTab(WidgetTester tester, String key) async {
  final tab = find.byKey(Key(key));
  await tester.ensureVisible(tab);
  await tester.pumpAndSettle();
  await tester.tap(tab);
  await tester.pumpAndSettle();
}

void main() {
  group('day grouping (OD-175, OD-21 headings, Asia/Hebron)', () {
    const today = '2026-12-11';
    String header(String day) => historyDayHeader(
      day: day,
      today: today,
      todayLabel: 'Today · DATE',
      yesterdayLabel: 'Yesterday · DATE',
    );

    test('today, yesterday, then dd/MM/yyyy', () {
      expect(header('2026-12-11'), 'Today · 11/12');
      expect(header('2026-12-10'), 'Yesterday · 10/12');
      expect(header('2026-12-09'), '09/12/2026');
      expect(
        historyDayHeader(
          day: '2026-12-31',
          today: '2027-01-01',
          todayLabel: 'اليوم · DATE',
          yesterdayLabel: 'أمس · DATE',
        ),
        'أمس · 31/12',
      );
    });

    test('around midnight: 23:30 and 00:30 Hebron fall on their own days', () {
      final rows = groupByBusinessDay<DateTime>([
        DateTime.utc(2026, 12, 10, 22, 30), // 00:30 on the 11th
        DateTime.utc(2026, 12, 10, 21, 30), // 23:30 on the 10th
      ], (at) => at);
      expect(
        [
          for (final row in rows)
            switch (row) {
              HistoryDayRow(:final day) => day,
              HistoryEntryRow() => '·',
            },
        ],
        ['2026-12-11', '·', '2026-12-10', '·'],
      );
    });

    test('DST change days (24 Oct 2026 +3→+2, 28 Mar 2026 +2→+3)', () {
      List<String> days(List<DateTime> at) => [
        for (final row in groupByBusinessDay<DateTime>(at, (a) => a))
          if (row is HistoryDayRow<DateTime>) row.day,
      ];
      expect(
        days([
          DateTime.utc(2026, 10, 23, 21, 30),
          DateTime.utc(2026, 10, 23, 20, 30),
        ]),
        ['2026-10-24', '2026-10-23'],
      );
      expect(
        days([
          DateTime.utc(2026, 3, 27, 22, 30),
          DateTime.utc(2026, 3, 27, 21, 30),
        ]),
        ['2026-03-28', '2026-03-27'],
      );
    });
  });

  group('history models (strict parsing, server strings)', () {
    test('a minimized item parses; a phone-free shape is all there is', () {
      final item = HistoryItem.fromJson(
        historyJson(1, amount: '480.00', collected: '480.00'),
      );
      expect(item.isCod, isTrue);
      expect(item.collectedAmount, '480.00');
      expect(item.finalizedAt.isUtc, isTrue);
      expect(
        () => HistoryItem.fromJson({...historyJson(2), 'status': 'ASSIGNED'}),
        throwsA(isA<ApiFailure>()),
      );
      expect(
        () => HistoryItem.fromJson({...historyJson(3), 'amountToCollect': 4.8}),
        throwsA(isA<ApiFailure>()),
      );
    });

    test('a day summary keeps the money strings', () {
      final summary = DaySummary.fromJson(daySummaryJson());
      expect(summary.expectedOpen, '187.50');
      expect(summary.collectedToday, '480.00');
    });
  });

  group('History tab', () {
    late FakeBackend backend;
    setUp(() => backend = FakeBackend());

    testWidgets('four items in the bar; History opens with today\'s range '
        'and the summary stats', (tester) async {
      tall(tester);
      serveDriver(backend, history: [historyJson(1)]);
      await pumpDriver(tester, backend);
      for (final (index, label) in [
        'Home',
        'Tasks',
        'History',
        'Account',
      ].indexed) {
        expect(
          find.descendant(
            of: find.byKey(Key('shell.nav.$index')),
            matching: find.text(label),
          ),
          findsOneWidget,
        );
      }
      await openHistory(tester);
      final first = historyReads(backend).first;
      expect(first.query, containsPair('from', '2026-12-11'));
      expect(first.query, containsPair('to', '2026-12-11'));
      expect(first.query, containsPair('pageSize', '25'));
      expect(first.query.containsKey('status'), isFalse);
      expect(find.byKey(const Key('history.summary')), findsOneWidget);
      expect(entry('h-0001'), findsOneWidget);
    });

    testWidgets('summary card: server figures and money strings; zeros; '
        'a failed read offers retry', (tester) async {
      tall(tester);
      serveDriver(backend);
      await pumpDriver(tester, backend);
      await openHistory(tester);
      Finder figure(String key, String text) => find.descendant(
        of: find.byKey(Key('history.summary.$key')),
        matching: find.text(text),
      );
      expect(figure('delivered', '2'), findsOneWidget);
      expect(figure('failed', '1'), findsOneWidget);
      expect(figure('collected', '480 ₪'), findsOneWidget);
      // Three figures only: no box, no "still to collect" here.
      expect(find.byKey(const Key('history.summary.expected')), findsNothing);
      // Zero day.
      backend.on(
        'GET /driver/summary/day',
        (_) => ok(
          daySummaryJson(
            delivered: 0,
            failed: 0,
            expected: '0.00',
            collected: '0.00',
          ),
        ),
      );
      await refresh(tester);
      expect(figure('delivered', '0'), findsOneWidget);
      expect(figure('collected', '0 ₪'), findsOneWidget);
      // A failure: a calm line with retry, no invented zeros.
      backend.on('GET /driver/summary/day', (_) => refuse(503));
      await refresh(tester);
      expect(find.byKey(const Key('history.summary.error')), findsOneWidget);
      expect(find.byKey(const Key('history.summary.delivered')), findsNothing);
      backend.on('GET /driver/summary/day', (_) => ok(daySummaryJson()));
      await tester.tap(find.byKey(const Key('history.summary.retry')));
      await tester.pumpAndSettle();
      expect(figure('delivered', '2'), findsOneWidget);
    });

    testWidgets('entries are grouped under Today, Yesterday and older dates', (
      tester,
    ) async {
      tall(tester);
      serveDriver(
        backend,
        history: [
          historyJson(1, finalizedAt: '2026-12-11T09:00:00.000000Z'),
          historyJson(2, finalizedAt: '2026-12-10T22:30:00.000000Z'),
          historyJson(3, finalizedAt: '2026-12-10T21:30:00.000000Z'),
          historyJson(4, finalizedAt: '2026-12-01T08:00:00.000000Z'),
        ],
      );
      await pumpDriver(tester, backend);
      await openHistory(tester);
      expect(find.text('Today · 11/12'), findsOneWidget);
      expect(find.text('Yesterday · 10/12'), findsOneWidget);
      expect(find.text('01/12/2026'), findsOneWidget);
      double top(Finder f) => tester.getTopLeft(f).dy;
      // 00:30 local belongs to today, 23:30 to yesterday; server order kept.
      expect(
        top(entry('h-0002')),
        lessThan(top(find.text('Yesterday · 10/12'))),
      );
      expect(
        top(entry('h-0003')),
        greaterThan(top(find.text('Yesterday · 10/12'))),
      );
      expect(top(entry('h-0004')), greaterThan(top(find.text('01/12/2026'))));
    });

    testWidgets('range and status filters reach the server; tab totals are '
        'the server\'s', (tester) async {
      tall(tester);
      serveDriver(
        backend,
        history: [
          historyJson(1),
          historyJson(2, status: 'FAILED_DELIVERY'),
          historyJson(3, status: 'FAILED_DELIVERY'),
        ],
      );
      await pumpDriver(tester, backend);
      await openHistory(tester);
      String total(String key) =>
          tester.widget<Text>(find.byKey(Key('history.total.$key'))).data!;
      expect(
        [total('ALL'), total('DELIVERED'), total('FAILED_DELIVERY')],
        ['3', '1', '2'],
      );
      await pickRange(tester, 'week');
      expect(
        historyReads(backend).last.query,
        containsPair('from', '2026-12-05'),
      );
      await pickRange(tester, 'month');
      expect(
        historyReads(backend).last.query,
        containsPair('from', '2026-11-12'),
      );
      expect(
        historyReads(backend).last.query,
        containsPair('to', '2026-12-11'),
      );
      await tapTab(tester, 'history.filter.FAILED_DELIVERY');
      expect(
        historyReads(backend).last.query,
        containsPair('status', 'FAILED_DELIVERY'),
      );
      expect(entry('h-0001'), findsNothing);
      expect(entry('h-0002'), findsOneWidget);
    });

    testWidgets('cards: outcome badge, number, name, place, time and the COD '
        'pill', (tester) async {
      tall(tester);
      serveDriver(
        backend,
        history: [
          historyJson(1, amount: '480.00', collected: '480.00'),
          historyJson(2, status: 'FAILED_DELIVERY', amount: '25.00'),
          historyJson(3),
        ],
      );
      await pumpDriver(tester, backend);
      await openHistory(tester);
      Finder inCard(String id, Finder f) =>
          find.descendant(of: entry(id), matching: f);
      expect(inCard('h-0001', find.text('Delivered')), findsOneWidget);
      expect(inCard('h-0001', find.textContaining('Nablus')), findsOneWidget);
      expect(inCard('h-0001', find.text('10:00 AM')), findsOneWidget);
      expect(
        inCard('h-0001', find.textContaining('Collected')),
        findsOneWidget,
      );
      expect(inCard('h-0002', find.text('Delivery failed')), findsOneWidget);
      expect(inCard('h-0002', find.text('Not collected')), findsOneWidget);
      expect(
        inCard('h-0003', find.byKey(const Key('historyCard.collection'))),
        findsNothing,
      );
    });

    testWidgets('read-only details: no phone, street or action bar', (
      tester,
    ) async {
      tall(tester);
      serveDriver(
        backend,
        history: [
          historyJson(1, status: 'FAILED_DELIVERY', reason: 'WRONG_ADDRESS'),
        ],
      );
      await pumpDriver(tester, backend);
      await openHistory(tester);
      final before = backend.calls.length;
      await tester.tap(entry('h-0001'));
      await tester.pumpAndSettle();
      expect(find.text('Parcel details'), findsOneWidget);
      expect(find.byKey(const Key('details.tracking')), findsOneWidget);
      expect(find.text('Wrong address'), findsOneWidget);
      expect(find.text('Nablus'), findsOneWidget);
      expect(find.text('Rafidia'), findsOneWidget);
      expect(find.byType(ActionBar), findsNothing);
      expect(find.byIcon(Icons.call_outlined), findsNothing);
      expect(find.text('Phone number'), findsNothing);
      expect(find.text('Open in maps'), findsNothing);
      expect(find.text('Read only: this task is finished.'), findsOneWidget);
      // Nothing is fetched to open it.
      expect(backend.calls.length, before);
      await tester.tap(find.byType(BackButtonIcon));
      await tester.pumpAndSettle();
      expect(entry('h-0001'), findsOneWidget);
    });

    testWidgets('empty, error and footer retry states', (tester) async {
      tall(tester);
      serveDriver(backend);
      await pumpDriver(tester, backend);
      await openHistory(tester);
      expect(find.text('No finished tasks in this period.'), findsOneWidget);
      backend.on('GET /driver/tasks/history', serveHistory([], failPages: {1}));
      await pickRange(tester, 'week');
      expect(find.text('Try again'), findsWidgets);
      expect(find.text('No finished tasks in this period.'), findsNothing);
      // Page 2 fails: the footer retries without replacing page 1.
      backend.on(
        'GET /driver/tasks/history',
        serveHistory(
          [for (var i = 1; i <= 30; i++) historyJson(i)],
          failPages: {2},
        ),
      );
      await pickRange(tester, 'month');
      await tester.scrollUntilVisible(
        find.byKey(const Key('history.footer.retry')),
        600,
        scrollable: _vertical.first,
      );
      await tester.pumpAndSettle();
      // Page 1 stays: its last entry is still above the retry row.
      expect(entry('h-0025'), findsOneWidget);
      expect(entry('h-0026'), findsNothing);
      backend.on(
        'GET /driver/tasks/history',
        serveHistory([for (var i = 1; i <= 30; i++) historyJson(i)]),
      );
      await tester.tap(
        find.descendant(
          of: find.byKey(const Key('history.footer.retry')),
          matching: find.text('Try again'),
        ),
      );
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(
        entry('h-0030'),
        600,
        scrollable: _vertical.first,
      );
      expect(entry('h-0030'), findsOneWidget);
    });

    testWidgets('skeletons while the first page loads', (tester) async {
      tall(tester);
      final gate = Completer<void>();
      serveDriver(backend);
      backend.on(
        'GET /driver/tasks/history',
        held(gate, () => serveHistoryNow([historyJson(1)])),
      );
      await pumpDriver(tester, backend);
      await tester.tap(find.byKey(const Key('shell.nav.2')));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 50));
      expect(find.byKey(const Key('history.skeletons')), findsOneWidget);
      gate.complete();
      await tester.pumpAndSettle();
      expect(entry('h-0001'), findsOneWidget);
    });

    testWidgets('search: its own screen over the chosen range; 250 ms, '
        '2 characters, q reaches the server; back keeps it', (tester) async {
      tall(tester);
      serveDriver(
        backend,
        history: [
          historyJson(1, recipientName: 'Rana Odeh'),
          historyJson(2, recipientName: 'Sami Khalil'),
        ],
      );
      await pumpDriver(tester, backend);
      await openHistory(tester);
      await pickRange(tester, 'week');
      await tester.tap(find.byKey(const Key('history.searchToggle')));
      await tester.pumpAndSettle();
      await tester.enterText(find.byKey(const Key('history.search')), 's');
      await tester.pump(searchDebounce);
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('history.search.min')), findsOneWidget);
      expect(
        historyReads(backend).where((c) => c.query.containsKey('q')),
        isEmpty,
      );
      await tester.enterText(find.byKey(const Key('history.search')), 'sami');
      await tester.pump(const Duration(milliseconds: 249));
      expect(
        historyReads(backend).where((c) => c.query.containsKey('q')),
        isEmpty,
      );
      await tester.pump(const Duration(milliseconds: 1));
      await tester.pumpAndSettle();
      expect(historyReads(backend).last.query, containsPair('q', 'sami'));
      expect(
        historyReads(backend).last.query,
        containsPair('from', '2026-12-05'),
      );
      expect(entry('h-0001'), findsNothing);
      expect(entry('h-0002'), findsOneWidget);
      await tester.tap(entry('h-0002'));
      await tester.pumpAndSettle();
      expect(find.text('Read only: this task is finished.'), findsOneWidget);
      await tester.tap(find.byType(BackButtonIcon));
      await tester.pumpAndSettle();
      expect(find.widgetWithText(TextField, 'sami'), findsOneWidget);
      expect(entry('h-0002'), findsOneWidget);
    });

    testWidgets('each tab keeps its state and scroll position', (tester) async {
      serveDriver(
        backend,
        tasks: [for (var i = 1; i <= 20; i++) taskJson(i)],
        history: [for (var i = 1; i <= 20; i++) historyJson(i)],
      );
      await pumpDriver(tester, backend);
      await tester.tap(find.byKey(const Key('shell.nav.1')));
      await tester.pumpAndSettle();
      // Tasks: filter and scroll.
      await tapTab(tester, 'tasks.filter.ASSIGNED');
      await tester.drag(_vertical.first, const Offset(0, -600));
      await tester.pumpAndSettle();
      final tasksOffset = tester
          .state<ScrollableState>(_vertical.first)
          .position
          .pixels;
      expect(tasksOffset, greaterThan(0));
      await openHistory(tester);
      await pickRange(tester, 'week');
      await tester.drag(_vertical.first, const Offset(0, -500));
      await tester.pumpAndSettle();
      final historyOffset = tester
          .state<ScrollableState>(_vertical.first)
          .position
          .pixels;
      final historyReadCount = historyReads(backend).length;
      await tester.tap(find.byKey(const Key('shell.nav.1')));
      await tester.pumpAndSettle();
      expect(
        tester.state<ScrollableState>(_vertical.first).position.pixels,
        tasksOffset,
      );
      // The Tasks filter is still the one chosen (scroll up to see it).
      await tester.drag(_vertical.first, const Offset(0, 3000));
      await tester.pumpAndSettle();
      expect(
        tester
            .widget<FilterTab>(
              find.ancestor(
                of: find.byKey(const Key('tasks.filter.ASSIGNED')),
                matching: find.byType(FilterTab),
              ),
            )
            .selected,
        isTrue,
      );
      await openHistory(tester);
      expect(
        tester.state<ScrollableState>(_vertical.first).position.pixels,
        historyOffset,
      );
      // Switching back did not reload the list.
      expect(historyReads(backend).length, historyReadCount);
    });
  });

  group('200% text at 360dp, Arabic and English', () {
    for (final locale in const [Locale('ar'), Locale('en')]) {
      testWidgets('history and its details (${locale.languageCode})', (
        tester,
      ) async {
        tester.platformDispatcher.textScaleFactorTestValue = 2;
        addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
        tester.view.physicalSize = const Size(1080, 2400);
        tester.view.devicePixelRatio = 3;
        addTearDown(tester.view.reset);
        final backend = FakeBackend();
        serveDriver(
          backend,
          history: [
            historyJson(
              1,
              amount: '1234.50',
              collected: '1234.50',
              recipientName: 'عبد الرحمن محمد أبو الهيجاء الطويل جدًا للاختبار',
            ),
            historyJson(
              2,
              status: 'FAILED_DELIVERY',
              amount: '5.250',
              currency: 'JOD',
            ),
          ],
        );
        await pumpDriver(tester, backend, locale: locale);
        await openHistory(tester);
        expect(tester.takeException(), isNull);
        await tester.scrollUntilVisible(
          entry('h-0002'),
          300,
          scrollable: _vertical.first,
        );
        expect(tester.takeException(), isNull);
        await tester.tap(entry('h-0002'));
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
        await tester.drag(_vertical.first, const Offset(0, -2000));
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
      });
    }
  });

  group('TalkBack walk of the new screens', () {
    for (final locale in const [Locale('ar'), Locale('en')]) {
      testWidgets('history and details (${locale.languageCode})', (
        tester,
      ) async {
        final semantics = tester.ensureSemantics();
        final backend = FakeBackend();
        serveDriver(
          backend,
          history: [
            historyJson(1, amount: '480.00', collected: '480.00'),
            historyJson(2, status: 'FAILED_DELIVERY'),
          ],
        );
        await pumpDriver(tester, backend, locale: locale);
        await openHistory(tester);
        await expectAccessible(tester, 'history');
        final labels = walkSemantics(tester).map(semanticsName).join(' | ');
        // Badges and money are named (OD-165).
        expect(
          labels,
          contains(locale.languageCode == 'ar' ? 'النتيجة:' : 'Outcome:'),
        );
        expect(
          labels,
          contains(locale.languageCode == 'ar' ? 'شيكل' : 'shekels'),
        );
        await tester.tap(entry('h-0001'));
        await tester.pumpAndSettle();
        await expectAccessible(tester, 'history details');
        semantics.dispose();
      });
    }
  });
}

/// The page answer for a held request.
ResponseBody serveHistoryNow(List<Map<String, Object?>> all) => ok({
  'items': all,
  'total': all.length,
  'totals': {'all': all.length, 'delivered': all.length, 'failed': 0},
  'page': 1,
  'pageSize': 25,
  'from': '2026-12-11',
  'to': '2026-12-11',
});
