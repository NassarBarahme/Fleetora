import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';

import '../../app/localization/copy.dart';
import 'feedback.dart';
import 'layout.dart';

/// List pieces shared by Tasks and History (DESIGN_SYSTEM_MOBILE.md §13).

/// The one-line search field of Tasks and History (OD-166, OD-176). One line, 44dp, filled light background without a heavy
/// outline.
class SearchField extends StatelessWidget {
  const SearchField({
    super.key,
    required this.controller,
    required this.fieldKey,
    required this.clearKey,
    required this.label,
    required this.hint,
  });
  final TextEditingController controller;
  final Key fieldKey;
  final Key clearKey;

  /// The field's accessible name; [hint] shows what it covers.
  final String label;
  final String hint;

  @override
  Widget build(BuildContext context) {
    const none = OutlineInputBorder(
      borderRadius: BorderRadius.all(Radius.circular(FleetoraRadius.control)),
      borderSide: BorderSide(color: FleetoraColors.border),
    );
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
      child: TextField(
        key: fieldKey,
        controller: controller,
        autofocus: true,
        maxLines: 1,
        textInputAction: TextInputAction.search,
        decoration: InputDecoration(
          isDense: true,
          constraints: const BoxConstraints(minHeight: 44),
          contentPadding: const EdgeInsets.symmetric(vertical: 10),
          filled: true,
          fillColor: FleetoraColors.surface,
          border: none,
          enabledBorder: none,
          hintText: hint,
          // The field's accessible name; the hint shows what it covers.
          labelText: label,
          floatingLabelBehavior: FloatingLabelBehavior.never,
          prefixIcon: const Icon(Icons.search_outlined, size: 20),
          suffixIcon: controller.text.isEmpty
              ? null
              : IconButton(
                  key: clearKey,
                  tooltip: context.tr('tasks_searchClear'),
                  icon: const Icon(Icons.clear_outlined, size: 20),
                  onPressed: controller.clear,
                ),
        ),
      ),
    );
  }
}

/// Three placeholder cards while the first page loads, announced once as
/// loading (polite live region). Static: nothing moves (reduced motion).
class CardSkeletons extends StatelessWidget {
  const CardSkeletons({super.key, required this.label});
  final String label;

  @override
  Widget build(BuildContext context) {
    Widget bar(double width, double height) => Container(
      width: width,
      height: height,
      decoration: BoxDecoration(
        color: FleetoraColors.primarySubtle,
        borderRadius: BorderRadius.circular(4),
      ),
    );
    return Semantics(
      liveRegion: true,
      label: label,
      excludeSemantics: true,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: Gaps.screen),
        child: Column(
          children: [
            for (var i = 0; i < 3; i++)
              Padding(
                padding: const EdgeInsets.only(bottom: Gaps.cards),
                child: Card(
                  child: Padding(
                    padding: const EdgeInsets.all(16),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [bar(96, 20), const Spacer(), bar(72, 12)],
                        ),
                        const SizedBox(height: 12),
                        bar(180, 16),
                        const SizedBox(height: 8),
                        bar(240, 12),
                        const SizedBox(height: 16),
                        bar(120, 24),
                      ],
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

/// OD-134 footer retry row: below the loaded tasks, never instead of them.
class FooterRetry extends StatelessWidget {
  const FooterRetry({super.key, required this.message, required this.onRetry});
  final String message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      NoticeBox(
        message: message,
        tone: StatusTone.danger,
        icon: Icons.error_outlined,
      ),
      const SizedBox(height: 8),
      FleetoraButton(
        label: context.tr('retry'),
        icon: Icons.refresh_outlined,
        onPressed: onRetry,
      ),
    ],
  );
}
