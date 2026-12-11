import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';

/// Layout pieces of the driver app redesign (DESIGN_SYSTEM_MOBILE.md §13,
/// OD-166): one card (radius 12, 1px token border, no shadow), small section
/// labels, the 8dp grid.
abstract final class Gaps {
  /// Screen margins.
  static const screen = 16.0;

  /// Between cards.
  static const cards = 12.0;
}

/// A small muted section label (12, semibold) read as a header.
class SectionLabel extends StatelessWidget {
  const SectionLabel(this.text, {super.key, this.padding});
  final String text;
  final EdgeInsetsGeometry? padding;

  @override
  Widget build(BuildContext context) => Padding(
    padding: padding ?? const EdgeInsetsDirectional.fromSTEB(4, 16, 4, 8),
    child: Semantics(
      header: true,
      container: true,
      child: Text(
        text,
        style: Theme.of(context).textTheme.labelMedium
            ?.copyWith(color: FleetoraColors.mutedForeground),
      ),
    ),
  );
}

/// The one card of the app: the theme's card with a 16dp inset, optionally
/// with its own section label inside, at the top.
class SectionCard extends StatelessWidget {
  const SectionCard({
    super.key,
    required this.children,
    this.label,
    this.padding = const EdgeInsets.all(16),
  });
  final String? label;
  final List<Widget> children;
  final EdgeInsetsGeometry padding;

  @override
  Widget build(BuildContext context) {
    final label = this.label;
    return Card(
      child: Padding(
        padding: padding,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (label != null)
              SectionLabel(label, padding: const EdgeInsets.only(bottom: 8)),
            // Below the label in reading order, never merged into it.
            Semantics(
              container: true,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: children,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Up to two initials of [name]: the first letter of its first and last
/// words. Arabic initials are separated by a space, so they never join.
String initialsOf(String name) {
  final words = name.trim().split(RegExp(r'\s+')).where((w) => w.isNotEmpty);
  if (words.isEmpty) return '';
  final first = words.first.characters.first;
  final last = words.length > 1 ? words.last.characters.first : '';
  final arabic = RegExp('[؀-ۿ]').hasMatch(first + last);
  return arabic && last.isNotEmpty
      ? '$first $last'
      : (first + last).toUpperCase();
}

/// A circular avatar with the driver's initials: navy, white text, no photo
/// and no network. Decorative: the name next to it is the accessible text.
class InitialsAvatar extends StatelessWidget {
  const InitialsAvatar({super.key, required this.name, this.size = 56});
  final String name;
  final double size;

  @override
  Widget build(BuildContext context) => ExcludeSemantics(
    child: Container(
      key: const Key('profile.avatar'),
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: const BoxDecoration(
        color: FleetoraColors.navy,
        shape: BoxShape.circle,
      ),
      child: Text(
        initialsOf(name),
        // Arabic initials read right to left in either UI language.
        textDirection: RegExp('[؀-ۿ]').hasMatch(name)
            ? TextDirection.rtl
            : TextDirection.ltr,
        textScaler: TextScaler.noScaling,
        style: Theme.of(context).textTheme.titleMedium
            ?.copyWith(color: FleetoraColors.surface),
      ),
    ),
  );
}
