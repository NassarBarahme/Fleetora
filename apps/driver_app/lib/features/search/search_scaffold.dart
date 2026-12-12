import 'dart:async';

import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';

import '../../app/localization/copy.dart';
import '../../core/widgets/offline_strip.dart';
import '../tasks/data/tasks_repository.dart' show searchQueryOrNull;

/// The search waits this long after the last keystroke (owner redesign task;
/// was 400 ms under OD-176).
const searchDebounce = Duration(milliseconds: 250);

/// A dedicated full-screen search (owner redesign task): back, one
/// autofocused field with a clear button, and the results ABOVE the keyboard
/// in a scrollable area that fills the rest of the screen (the scaffold
/// resizes for the keyboard; dragging the list hides it). Results follow the
/// typing: [searchDebounce] after the last keystroke, from 2 characters
/// (a one-line hint under 2); the screen's provider cancels the older
/// request (OD-176). The keyboard's search action only hides the keyboard
/// and never clears the results. The state survives opening a result and
/// coming back.
class SearchScaffold extends StatefulWidget {
  const SearchScaffold({
    super.key,
    required this.hint,
    required this.results,
    this.idle,
    this.keyPrefix = 'tasks.search',
  });

  /// Keys of the field (`prefix`), its clear button and the minimum hint.
  final String keyPrefix;

  /// The field's placeholder.
  final String hint;

  /// The results for the applied server query (trimmed, 2..64 characters).
  final Widget Function(String query) results;

  /// Shown before a query applies (empty field).
  final Widget? idle;

  @override
  State<SearchScaffold> createState() => _SearchScaffoldState();
}

class _SearchScaffoldState extends State<SearchScaffold> {
  final _controller = TextEditingController();
  final _focus = FocusNode();
  Timer? _debounce;

  /// The text in the field.
  String _text = '';

  /// The query the server searches (after the debounce); null = none.
  String? _applied;

  @override
  void initState() {
    super.initState();
    _controller.addListener(() {
      if (_controller.text == _text) return;
      setState(() => _text = _controller.text);
      _schedule(_controller.text);
    });
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _controller.dispose();
    _focus.dispose();
    super.dispose();
  }

  void _schedule(String text) {
    _debounce?.cancel();
    final next = searchQueryOrNull(text);
    if (next == null) {
      // Under 2 characters or empty: no search, nothing stale on screen.
      if (_applied != null) setState(() => _applied = null);
      return;
    }
    _debounce = Timer(searchDebounce, () {
      if (mounted && next != _applied) setState(() => _applied = next);
    });
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final applied = _applied;
    final short = _text.trim().isNotEmpty && searchQueryOrNull(_text) == null;
    return Scaffold(
      resizeToAvoidBottomInset: true,
      appBar: AppBar(
        backgroundColor: FleetoraColors.background,
        surfaceTintColor: FleetoraColors.background,
        foregroundColor: FleetoraColors.navy,
        scrolledUnderElevation: 0,
        titleSpacing: 0,
        // Grows with the text size, so the field is never cut.
        toolbarHeight: MediaQuery.textScalerOf(context).scale(16) + 40,
        // Named by its hint also once text is typed (TalkBack).
        title: Semantics(
          label: widget.hint,
          child: TextField(
            key: Key(widget.keyPrefix),
            controller: _controller,
            focusNode: _focus,
            autofocus: true,
            textInputAction: TextInputAction.search,
            // The keyboard's search key only hides the keyboard.
            onSubmitted: (_) => _focus.unfocus(),
            maxLength: 64,
            style: text.bodyLarge,
            decoration: InputDecoration(
              hintText: widget.hint,
              counterText: '',
              filled: true,
              fillColor: FleetoraColors.surface,
              isDense: true,
              contentPadding: const EdgeInsetsDirectional.fromSTEB(
                12,
                12,
                4,
                12,
              ),
              prefixIcon: const Icon(
                Icons.search_outlined,
                color: FleetoraColors.mutedForeground,
              ),
              suffixIcon: _text.isEmpty
                  ? null
                  : IconButton(
                      key: Key('${widget.keyPrefix}.clear'),
                      tooltip: context.tr('tasks_searchClear'),
                      icon: const Icon(Icons.close_outlined),
                      onPressed: () {
                        _controller.clear();
                        _focus.requestFocus();
                      },
                    ),
            ),
          ),
        ),
        actions: const [SizedBox(width: 16)],
        bottom: const PreferredSize(
          preferredSize: Size.fromHeight(1),
          child: Divider(height: 1, thickness: 1, color: FleetoraColors.border),
        ),
      ),
      body: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const OfflineStrip(),
          if (short)
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
              child: Text(
                context.tr('tasks_searchMin'),
                key: Key('${widget.keyPrefix}.min'),
                style: text.bodySmall?.copyWith(
                  color: FleetoraColors.mutedForeground,
                ),
              ),
            ),
          Expanded(
            child: applied == null
                ? widget.idle ?? const SizedBox.shrink()
                : KeyedSubtree(
                    key: ValueKey('search.results.$applied'),
                    child: widget.results(applied),
                  ),
          ),
        ],
      ),
    );
  }
}

/// "لا نتائج لـ …" / "No results for …" with the query, for a search screen.
String noResultsFor(BuildContext context, String query) =>
    context.tr('search_noResults').replaceAll('QUERY', query);
