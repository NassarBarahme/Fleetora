import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/localization/copy.dart';
import '../../core/widgets/feedback.dart';
import '../../core/widgets/surfaces.dart';
import '../search/search_scaffold.dart';
import 'data/history.dart';
import 'history_controller.dart';
import 'history_dates.dart';
import 'history_page.dart' show HistoryRowsList;

/// History search (owner redesign task; DRIVER_API_V1 §9.1 `q`): the same
/// full-screen search as Tasks, over the range the History tab shows. The
/// results keep the day headers; an entry opens the read-only details above
/// this screen, so back returns to the same search.
class HistorySearchPage extends StatelessWidget {
  const HistorySearchPage({super.key, this.range = HistoryRange.today});
  final HistoryRange range;

  @override
  Widget build(BuildContext context) => SearchScaffold(
    hint: context.tr('history_searchHint'),
    keyPrefix: 'history.search',
    results: (query) => _Results(query: query, range: range),
  );
}

class _Results extends ConsumerWidget {
  const _Results({required this.query, required this.range});
  final String query;
  final HistoryRange range;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final key = HistoryQuery(range: range, search: query);
    final results = ref.watch(historyListProvider(key));
    const dismiss = ScrollViewKeyboardDismissBehavior.onDrag;
    return switch (results) {
      AsyncData(:final value) when !results.isLoading =>
        value.items.isEmpty
            ? ListView(
                keyboardDismissBehavior: dismiss,
                children: [
                  EmptyState(
                    key: const Key('history.searchEmpty'),
                    title: noResultsFor(context, query),
                  ),
                ],
              )
            : HistoryRowsList(
                state: value,
                query: key,
                rows: groupByBusinessDay(
                  value.items,
                  (HistoryItem item) => item.finalizedAt,
                ),
                openPath: '/history/search/entry',
              ),
      AsyncError(:final error) when !results.isLoading => ListView(
        keyboardDismissBehavior: dismiss,
        children: [
          ErrorView(
            error: error,
            onRetry: () => ref.invalidate(historyListProvider(key)),
          ),
        ],
      ),
      _ => ListView(
        keyboardDismissBehavior: dismiss,
        padding: const EdgeInsets.all(16),
        children: [
          RowSkeletons(
            key: const Key('history.skeletons'),
            label: context.tr('history_loading'),
          ),
        ],
      ),
    };
  }
}
