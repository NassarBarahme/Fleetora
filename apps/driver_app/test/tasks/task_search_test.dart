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

  group('Tasks search screen (server q, owner redesign task)', () {
    late FakeBackend backend;
    setUp(() => backend = FakeBackend());

    /// A tall phone, so every row the search keeps is built at once.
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

    testWidgets('Search opens its own full-screen route: back arrow, one '
        'autofocused field with the hint; back returns to Tasks', (
      tester,
    ) async {
      tall(tester);
      twoTasks();
      await signedIn(tester, backend);
      final toggle = find.byKey(const Key('tasks.searchToggle'));
      expect(tester.widget<IconButton>(toggle).tooltip, 'Search tasks');
      // The old inline field and its chip are gone.
      expect(find.byKey(search), findsNothing);
      await tester.tap(toggle);
      await tester.pumpAndSettle();
      expect(find.byKey(search), findsOneWidget);
      expect(tester.widget<TextField>(find.byKey(search)).autofocus, isTrue);
      expect(find.byType(BackButton), findsOneWidget);
      expect(
        find.text('Name, tracking number or last phone digits'),
        findsOneWidget,
      );
      // Full screen: the bottom bar is covered.
      expect(find.byKey(const Key('shell.nav')).hitTestable(), findsNothing);
      await tester.tap(find.byType(BackButton));
      await tester.pumpAndSettle();
      expect(find.byKey(search), findsNothing);
      expect(card('p-0001'), findsOneWidget);
      expect(find.byKey(const Key('tasks.search.chip')), findsNothing);
    });

    testWidgets('results follow the typing: 250 ms after the last keystroke, '
        'from 2 characters, with a hint below 2', (tester) async {
      tall(tester);
      twoTasks();
      await signedIn(tester, backend);
      await openSearch(tester);
      expect(searchDebounce, const Duration(milliseconds: 250));
      await tester.enterText(find.byKey(search), 'r');
      await tester.pump(const Duration(seconds: 1));
      await tester.pumpAndSettle();
      expect(searchReads(backend), isEmpty);
      expect(
        find.text('Type at least 2 characters to search.'),
        findsOneWidget,
      );
      await tester.enterText(find.byKey(search), 'ra');
      await tester.pump(const Duration(milliseconds: 100));
      await tester.enterText(find.byKey(search), 'ran');
      await tester.pump(const Duration(milliseconds: 249));
      expect(searchReads(backend), isEmpty);
      await tester.pump(const Duration(milliseconds: 1));
      await tester.pumpAndSettle();
      // One read for the last text only (the 'ra' timer was replaced).
      expect([for (final c in searchReads(backend)) c.query['q']], ['ran']);
      expect(find.byKey(const Key('tasks.search.min')), findsNothing);
      expect(card('p-0001'), findsOneWidget);
      expect(card('p-0002'), findsNothing);
    });

    testWidgets('a newer query cancels the older request; skeleton rows '
        'while it loads', (tester) async {
      tall(tester);
      final pending = <Completer<void>>[];
      final serve = serveTasks([
        taskJson(1, recipientName: 'Rana Odeh'),
        taskJson(2, recipientName: 'Sami Khalil'),
      ]);
      backend.on('GET /driver/tasks', (call) async {
        if (call.query['q'] == 'rana') {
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
      for (var i = 0; i < 20 && searchReads(backend, 'rana').isEmpty; i++) {
        await tester.pump(const Duration(milliseconds: 10));
      }
      expect(find.byKey(const Key('tasks.skeletons')), findsOneWidget);
      final first = searchReads(backend, 'rana').first;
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

    testWidgets('the keyboard search key hides the keyboard and keeps the '
        'results; a result opens details and back keeps the search', (
      tester,
    ) async {
      tall(tester);
      twoTasks();
      backend.on(
        'GET /driver/parcels/p-0002',
        (_) => ok(
          parcelJson(2, status: 'ASSIGNED', latitude: null, longitude: null),
        ),
      );
      await signedIn(tester, backend);
      await type(tester, 'sami');
      await tester.testTextInput.receiveAction(TextInputAction.search);
      await tester.pumpAndSettle();
      expect(find.widgetWithText(TextField, 'sami'), findsOneWidget);
      expect(card('p-0002'), findsOneWidget);
      await tester.tap(card('p-0002'));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('details.recipientName')), findsOneWidget);
      await tester.tap(find.byType(BackButton));
      await tester.pumpAndSettle();
      expect(find.widgetWithText(TextField, 'sami'), findsOneWidget);
      expect(card('p-0002'), findsOneWidget);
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

    for (final (code, empty) in [
      ('en', 'No results for “zzz”'),
      ('ar', 'لا نتائج لـ «zzz»'),
    ]) {
      testWidgets('$code: no match says so with the text; Clear empties the '
          'field', (tester) async {
        tall(tester);
        backend.on('GET /driver/tasks', serveTasks([taskJson(1)]));
        await signedIn(tester, backend, locale: Locale(code));
        await type(tester, 'zzz');
        expect(find.text(empty), findsOneWidget);
        expect(card('p-0001'), findsNothing);
        final clear = find.byKey(const Key('tasks.search.clear'));
        expect(tester.getSize(clear).height, greaterThanOrEqualTo(48));
        await tester.tap(clear);
        await tester.pumpAndSettle();
        expect(find.widgetWithText(TextField, 'zzz'), findsNothing);
        expect(find.text(empty), findsNothing);
      });
    }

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
      expect(find.textContaining('No results'), findsNothing);
      expect(find.text('Try again'), findsWidgets);
    });
  });
}
