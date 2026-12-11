import 'package:fleetora_driver/features/tasks/data/task.dart';
import 'package:fleetora_driver/features/tasks/task_search.dart';
import 'package:fleetora_driver/features/tasks/tasks_page.dart'
    show searchDebounce;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/fakes.dart';
import '../support/ui.dart';
import '../support/task_fixtures.dart';
import 'parcel_number_test.dart' show legacy;
import 'tasks_page_test.dart' show card, signedIn, taskCalls;

/// OD-176: the Tasks search runs on the server (`q`, DRIVER_API_V1 §9.2).
/// `normalizeForSearch` / `matchesTask` remain for the sample source and the
/// fake server of these tests.
Task task(Map<String, Object?> json) => Task.fromJson(json);

const search = Key('tasks.search');

/// Types [text] and waits out the OD-176 debounce, so the server search ran.
Future<void> type(WidgetTester tester, String text) async {
  // The field is behind the app bar's Search (OD-166).
  await openSearch(tester);
  await tester.enterText(find.byKey(search), text);
  await tester.pump(searchDebounce);
  await tester.pumpAndSettle();
}

/// The list reads that carried `q`.
List<Call> searchReads(FakeBackend backend, [String? q]) => [
  for (final c in taskCalls(backend))
    if (c.query.containsKey('q') && (q == null || c.query['q'] == q)) c,
];

/// Only the list reads (25 per page); the summary's 1-item reads are apart.
int listReads(FakeBackend backend) =>
    taskCalls(backend).where((c) => c.query['pageSize'] == '25').length;

void main() {
  group('normalizeForSearch', () {
    test(
      'Arabic: alef and hamza forms, taa marbuta, alef maqsura, tashkeel',
      () {
        expect(normalizeForSearch('أحمد'), normalizeForSearch('احمد'));
        expect(normalizeForSearch('إيمان'), normalizeForSearch('ايمان'));
        expect(normalizeForSearch('آمنة'), normalizeForSearch('امنه'));
        expect(normalizeForSearch('مُحَمَّد'), 'محمد');
        expect(normalizeForSearch('مصطفى'), normalizeForSearch('مصطفي'));
        expect(normalizeForSearch('ـسـامـي'), 'سامي');
      },
    );

    test('digits: Arabic-Indic and Persian become Latin; case folds', () {
      expect(normalizeForSearch('٠٥٩٩ ۱۲۳'), '0599 123');
      expect(normalizeForSearch('FL-D614'), 'fl-d614');
    });
  });

  group('matchesTask', () {
    final rana = task({
      ...taskJson(1, recipientName: 'Rana Odeh'),
      'destinationLandmark': 'Near the mosque',
    });
    final ahmad = task(taskJson(2, recipientName: 'أحمد عودة'));
    final old = task({...taskJson(3), 'trackingNumber': legacy});

    test('tracking number: whole, grouped, partial digits', () {
      expect(matchesTask(rana, '1000000001'), isTrue);
      expect(matchesTask(rana, '100 000 0001'), isTrue);
      expect(matchesTask(rana, '0001'), isTrue);
      expect(matchesTask(rana, '٠٠٠١'), isTrue);
      expect(matchesTask(old, 'd614f9'), isTrue);
      expect(matchesTask(old, 'fl-d614'), isTrue);
    });

    test('phone: E.164, national, grouped, partial', () {
      for (final query in [
        '+970599123456',
        '0599123456',
        '059 912',
        '9123456',
      ]) {
        expect(matchesTask(rana, query), isTrue, reason: query);
      }
      expect(matchesTask(rana, '0569'), isFalse);
    });

    test('name and address: partial words, any order, Arabic normalized', () {
      expect(matchesTask(rana, 'ran'), isTrue);
      expect(matchesTask(rana, 'odeh rana'), isTrue);
      expect(matchesTask(rana, 'rafidia'), isTrue);
      expect(matchesTask(rana, 'mosque'), isTrue);
      expect(matchesTask(ahmad, 'احمد'), isTrue);
      expect(matchesTask(ahmad, 'اَحْمَد عوده'), isTrue);
      expect(matchesTask(rana, 'rana khalil'), isFalse);
    });

    test('an empty query matches everything', () {
      expect(matchesTask(rana, '   '), isTrue);
    });
  });

  group('Tasks screen search (server, OD-176)', () {
    late FakeBackend backend;
    setUp(() => backend = FakeBackend());

    /// A tall phone, so every card the search keeps is built at once.
    void tall(WidgetTester tester) {
      tester.view.physicalSize = const Size(1080, 4800);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
    }

    void twoTasks() => backend.on(
      'GET /driver/tasks',
      serveTasks([
        taskJson(1, recipientName: 'Rana Odeh'),
        taskJson(2, recipientName: 'Sami Khalil'),
      ]),
    );

    testWidgets('OD-166: the field is hidden until Search opens it; a closed '
        'search keeps its query as a removable chip', (tester) async {
      tall(tester);
      twoTasks();
      await signedIn(tester, backend);
      expect(find.byKey(search), findsNothing);
      final toggle = find.byKey(const Key('tasks.searchToggle'));
      expect(tester.widget<IconButton>(toggle).tooltip, 'Search tasks');
      await tester.tap(toggle);
      await tester.pumpAndSettle();
      expect(find.byKey(search), findsOneWidget);
      expect(tester.widget<TextField>(find.byKey(search)).autofocus, isTrue);
      expect(
        tester.getSize(find.byKey(search)).height,
        greaterThanOrEqualTo(44),
      );
      // The placeholder names the phone suffix (OD-176).
      expect(
        find.text('Name, tracking number or last phone digits'),
        findsOneWidget,
      );
      await type(tester, 'Rana');
      expect(card('p-0002'), findsNothing);
      expect(tester.widget<IconButton>(toggle).tooltip, 'Close search');
      await tester.tap(toggle);
      await tester.pumpAndSettle();
      expect(find.byKey(search), findsNothing);
      expect(find.text('Search: Rana'), findsOneWidget);
      expect(card('p-0002'), findsNothing);
      // The result count is the server's total for the search.
      expect(find.text('Results: 1'), findsOneWidget);
      await tester.tap(find.byTooltip('Remove search'));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('tasks.search.chip')), findsNothing);
      expect(card('p-0002'), findsOneWidget);
      expect(find.byKey(const Key('tasks.results')), findsNothing);
    });

    testWidgets('searches on the server 400 ms after the last keystroke, '
        'from 2 characters, with a hint below 2', (tester) async {
      tall(tester);
      twoTasks();
      await signedIn(tester, backend);
      await openSearch(tester);
      await tester.enterText(find.byKey(search), 'r');
      await tester.pump(const Duration(seconds: 1));
      await tester.pumpAndSettle();
      expect(searchReads(backend), isEmpty);
      expect(
        find.text('Type at least 2 characters to search.'),
        findsOneWidget,
      );
      expect(card('p-0002'), findsOneWidget);
      await tester.enterText(find.byKey(search), 'ra');
      await tester.pump(const Duration(milliseconds: 200));
      await tester.enterText(find.byKey(search), 'ran');
      await tester.pump(const Duration(milliseconds: 399));
      expect(searchReads(backend), isEmpty);
      await tester.pump(const Duration(milliseconds: 1));
      await tester.pumpAndSettle();
      // One list read for the last text only (the 'ra' timer was replaced).
      expect(
        [
          for (final c in searchReads(backend))
            if (c.query['pageSize'] == '25') c.query['q'],
        ],
        ['ran'],
      );
      expect(find.byKey(const Key('tasks.search.min')), findsNothing);
      expect(card('p-0001'), findsOneWidget);
      expect(card('p-0002'), findsNothing);
      // The old loaded-tasks-only note is gone.
      expect(find.text('Search covers loaded tasks only.'), findsNothing);
    });

    testWidgets('a newer query cancels the older request; skeletons while '
        'it loads', (tester) async {
      tall(tester);
      final pending = <Completer<void>>[];
      final serve = serveTasks([
        taskJson(1, recipientName: 'Rana Odeh'),
        taskJson(2, recipientName: 'Sami Khalil'),
      ]);
      backend.on('GET /driver/tasks', (call) async {
        if (call.query['q'] == 'rana' && call.query['pageSize'] == '25') {
          final gate = Completer<void>();
          pending.add(gate);
          await gate.future;
        }
        return serve(call);
      });
      await signedIn(tester, backend);
      await openSearch(tester);
      await tester.enterText(find.byKey(search), 'rana');
      await tester.pump(searchDebounce);
      // Let the request reach the fake server (interceptors are async).
      for (var i = 0; i < 20 && searchReads(backend, 'rana').isEmpty; i++) {
        await tester.pump(const Duration(milliseconds: 10));
      }
      expect(find.byKey(const Key('tasks.skeletons')), findsOneWidget);
      final first = searchReads(
        backend,
        'rana',
      ).firstWhere((c) => c.query['pageSize'] == '25');
      await tester.enterText(find.byKey(search), 'sami');
      await tester.pump(searchDebounce);
      await tester.pumpAndSettle();
      expect(first.options!.cancelToken!.isCancelled, isTrue);
      expect(card('p-0002'), findsOneWidget);
      expect(card('p-0001'), findsNothing);
      for (final gate in pending) {
        gate.complete();
      }
      await tester.pumpAndSettle();
      // The cancelled answer never replaces the newer one.
      expect(card('p-0001'), findsNothing);
    });

    testWidgets('the tab counts and Results come from the server for the '
        'search', (tester) async {
      tall(tester);
      backend.on(
        'GET /driver/tasks',
        serveTasks([
          taskJson(1, recipientName: 'Nour A'),
          taskJson(2, status: 'OUT_FOR_DELIVERY', recipientName: 'Nour B'),
          taskJson(3, recipientName: 'Rami'),
        ]),
      );
      await signedIn(tester, backend);
      Text count(String key) =>
          tester.widget<Text>(find.byKey(Key('tasks.summary.$key')));
      expect(count('ALL').data, '3');
      await type(tester, 'nour');
      expect(count('ALL').data, '2');
      expect(count('ASSIGNED').data, '1');
      expect(count('OUT_FOR_DELIVERY').data, '1');
      // Every count read carried the query.
      final countReads = [
        for (final c in backend.calls)
          if (c.path == '/driver/tasks' && c.query['pageSize'] == '1') c,
      ];
      expect(countReads.where((c) => c.query['q'] == 'nour'), hasLength(4));
      final tab = find.byKey(const Key('tasks.filter.OUT_FOR_DELIVERY'));
      await tester.ensureVisible(tab);
      await tester.pumpAndSettle();
      await tester.tap(tab);
      await tester.pumpAndSettle();
      expect(card('p-0002'), findsOneWidget);
      expect(card('p-0001'), findsNothing);
      expect(find.text('Results: 1'), findsOneWidget);
    });

    testWidgets('pages of a search load the server\'s next page of matches', (
      tester,
    ) async {
      backend.on(
        'GET /driver/tasks',
        serveTasks([for (var i = 1; i <= 30; i++) taskJson(i)]),
      );
      await signedIn(tester, backend);
      await type(tester, 'Recipient');
      expect(find.text('Results: 30'), findsOneWidget);
      await tester.scrollUntilVisible(
        card('p-0030'),
        400,
        scrollable: find
            .byWidgetPredicate(
              (w) => w is Scrollable && w.axisDirection == AxisDirection.down,
            )
            .first,
      );
      await tester.pumpAndSettle();
      expect(
        searchReads(backend, 'Recipient').where((c) => c.query['page'] == '2'),
        hasLength(1),
      );
    });

    for (final (code, empty, clear) in [
      ('en', 'No tasks match your search.', 'Clear search'),
      ('ar', 'لا توجد مهام تطابق البحث.', 'مسح البحث'),
    ]) {
      testWidgets('$code: no match shows the empty state; Clear restores', (
        tester,
      ) async {
        tall(tester);
        backend.on('GET /driver/tasks', serveTasks([taskJson(1)]));
        await signedIn(tester, backend, locale: Locale(code));
        await type(tester, 'zzz');
        expect(find.text(empty), findsOneWidget);
        expect(card('p-0001'), findsNothing);
        expect(find.widgetWithText(TextField, 'zzz'), findsOneWidget);
        await tester.tap(find.text(clear));
        await tester.pumpAndSettle();
        expect(card('p-0001'), findsOneWidget);
        expect(find.widgetWithText(TextField, 'zzz'), findsNothing);
      });
    }

    testWidgets('the field has a clear button of at least 48dp', (
      tester,
    ) async {
      tall(tester);
      backend.on('GET /driver/tasks', serveTasks([taskJson(1), taskJson(2)]));
      await signedIn(tester, backend);
      expect(find.byKey(const Key('tasks.search.clear')), findsNothing);
      await type(tester, '0001');
      final clear = find.byKey(const Key('tasks.search.clear'));
      expect(tester.getSize(clear).height, greaterThanOrEqualTo(48));
      await tester.tap(clear);
      await tester.pumpAndSettle();
      expect(card('p-0002'), findsOneWidget);
    });

    testWidgets('a failed search is the Error state, not "no match"', (
      tester,
    ) async {
      tall(tester);
      final serve = serveTasks([taskJson(1)]);
      backend.on(
        'GET /driver/tasks',
        (call) => call.query.containsKey('q') ? refuse(503) : serve(call),
      );
      await signedIn(tester, backend);
      await type(tester, 'rana');
      expect(find.text('No tasks match your search.'), findsNothing);
      expect(find.text('Try again'), findsWidgets);
    });

    testWidgets('a pull-to-refresh keeps the query applied', (tester) async {
      tall(tester);
      twoTasks();
      await signedIn(tester, backend);
      await type(tester, 'sami');
      final reads = searchReads(
        backend,
        'sami',
      ).where((c) => c.query['pageSize'] == '25').length;
      await tester.tap(find.byKey(const Key('tasks.reload')));
      await tester.pumpAndSettle();
      expect(
        searchReads(backend, 'sami').where((c) => c.query['pageSize'] == '25'),
        hasLength(reads + 1),
      );
      expect(card('p-0001'), findsNothing);
      expect(card('p-0002'), findsOneWidget);
    });
  });
}
