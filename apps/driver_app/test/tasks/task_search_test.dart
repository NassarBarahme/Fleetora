import 'package:fleetora_driver/features/tasks/data/task.dart';
import 'package:fleetora_driver/features/tasks/task_search.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/fakes.dart';
import '../support/ui.dart';
import '../support/task_fixtures.dart';
import 'parcel_number_test.dart' show legacy;
import 'tasks_page_test.dart' show card, signedIn, taskCalls;

/// OD-154: the API has no search parameter (DRIVER_API_V1 §3.2), so search
/// filters only the tasks already loaded and says so when more pages exist.
Task task(Map<String, Object?> json) => Task.fromJson(json);

const search = Key('tasks.search');

Future<void> type(WidgetTester tester, String text) async {
  // The field is behind the app bar's Search (OD-166).
  await openSearch(tester);
  await tester.enterText(find.byKey(search), text);
  await tester.pumpAndSettle();
}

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

  group('Tasks screen search', () {
    late FakeBackend backend;
    setUp(() => backend = FakeBackend());

    /// A tall phone, so every card the search keeps is built at once.
    void tall(WidgetTester tester) {
      tester.view.physicalSize = const Size(1080, 4800);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
    }

    testWidgets('OD-166: the field is hidden until Search opens it; a closed '
        'search keeps its query as a removable chip', (tester) async {
      tall(tester);
      backend.on(
        'GET /driver/tasks',
        serveTasks([
          taskJson(1, recipientName: 'Rana Odeh'),
          taskJson(2, recipientName: 'Sami Khalil'),
        ]),
      );
      await signedIn(tester, backend);
      expect(find.byKey(search), findsNothing);
      final toggle = find.byKey(const Key('tasks.searchToggle'));
      expect(tester.widget<IconButton>(toggle).tooltip, 'Search tasks');
      await tester.tap(toggle);
      await tester.pumpAndSettle();
      expect(find.byKey(search), findsOneWidget);
      // Opened with the keyboard: the field has focus.
      expect(tester.widget<TextField>(find.byKey(search)).autofocus, isTrue);
      expect(
        tester.getSize(find.byKey(search)).height,
        greaterThanOrEqualTo(44),
      );
      await tester.enterText(find.byKey(search), 'Rana');
      await tester.pumpAndSettle();
      expect(card('p-0002'), findsNothing);
      // Close: the query stays applied and shows as a chip.
      expect(tester.widget<IconButton>(toggle).tooltip, 'Close search');
      await tester.tap(toggle);
      await tester.pumpAndSettle();
      expect(find.byKey(search), findsNothing);
      expect(find.text('Search: Rana'), findsOneWidget);
      expect(card('p-0002'), findsNothing);
      expect(find.text('Results: 1'), findsOneWidget);
      // Removing the chip clears the query.
      await tester.tap(find.byTooltip('Remove search'));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('tasks.search.chip')), findsNothing);
      expect(card('p-0002'), findsOneWidget);
      expect(find.byKey(const Key('tasks.results')), findsNothing);
    });

    testWidgets('filters loaded cards as you type and sends no request', (
      tester,
    ) async {
      tall(tester);
      backend.on(
        'GET /driver/tasks',
        serveTasks([
          taskJson(1, recipientName: 'Rana Odeh'),
          taskJson(2, recipientName: 'Sami Khalil'),
        ]),
      );
      await signedIn(tester, backend);
      final before = backend.calls.length;
      await type(tester, 'ran');
      expect(card('p-0001'), findsOneWidget);
      expect(card('p-0002'), findsNothing);
      await type(tester, '');
      expect(card('p-0002'), findsOneWidget);
      expect(backend.calls.length, before);
      // Everything is loaded: no "loaded tasks only" note.
      expect(find.byKey(const Key('tasks.search.partial')), findsNothing);
    });

    testWidgets('with more pages: the note shows and no page is fetched '
        'to search', (tester) async {
      backend.on(
        'GET /driver/tasks',
        serveTasks([for (var i = 1; i <= 30; i++) taskJson(i)]),
      );
      await signedIn(tester, backend);
      await type(tester, '0003');
      expect(find.text('Search covers loaded tasks only.'), findsOneWidget);
      expect(card('p-0003'), findsOneWidget);
      await tester.pumpAndSettle();
      expect(taskCalls(backend).where((c) => c.query['page'] == '2'), isEmpty);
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
        // The field survives the switch to the empty state with its text.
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

    testWidgets('a failed first page is the Error state, not "no match"', (
      tester,
    ) async {
      backend.on('GET /driver/tasks', serveTasks([], failPages: {1}));
      await signedIn(tester, backend);
      expect(find.text('No tasks match your search.'), findsNothing);
      expect(find.text('Try again'), findsWidgets);
    });

    testWidgets('a pull-to-refresh keeps the query applied', (tester) async {
      tall(tester);
      backend.on(
        'GET /driver/tasks',
        serveTasks([
          taskJson(1, recipientName: 'Rana Odeh'),
          taskJson(2, recipientName: 'Sami Khalil'),
        ]),
      );
      await signedIn(tester, backend);
      await type(tester, 'sami');
      final reads = listReads(backend);
      await tester.tap(find.byKey(const Key('tasks.reload')));
      await tester.pumpAndSettle();
      expect(listReads(backend), reads + 1);
      expect(card('p-0001'), findsNothing);
      expect(card('p-0002'), findsOneWidget);
    });
  });
}
