import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';

import '../../app/localization/copy.dart';
import 'layout.dart';

/// Surfaces of the calm redesign (DESIGN_SYSTEM_MOBILE.md, owner redesign
/// task): one light header per screen (only Home is navy), lists as rows
/// with 1px dividers inside ONE white grouped surface per section, status
/// as a small dot plus text. Token colors only.

/// The light header of every screen except Home: the page background, a
/// navy 20 semibold title, navy icons and a 1px divider under it.
class LightAppBar extends StatelessWidget implements PreferredSizeWidget {
  const LightAppBar({
    super.key,
    required this.title,
    this.actions = const [],
    this.bottom,
  });
  final String title;
  final List<Widget> actions;
  final PreferredSizeWidget? bottom;

  @override
  Size get preferredSize =>
      Size.fromHeight(kToolbarHeight + 1 + (bottom?.preferredSize.height ?? 0));

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return AppBar(
      backgroundColor: FleetoraColors.background,
      surfaceTintColor: FleetoraColors.background,
      foregroundColor: FleetoraColors.navy,
      scrolledUnderElevation: 0,
      elevation: 0,
      titleSpacing: NavigationToolbar.kMiddleSpacing,
      title: Text(
        title,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: text.titleLarge?.copyWith(color: FleetoraColors.navy),
      ),
      actions: [...actions, const SizedBox(width: 4)],
      bottom: PreferredSize(
        preferredSize: Size.fromHeight(1 + (bottom?.preferredSize.height ?? 0)),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ?bottom,
            const Divider(
              height: 1,
              thickness: 1,
              color: FleetoraColors.border,
            ),
          ],
        ),
      ),
    );
  }
}

/// ONE white grouped surface for a section: radius 12, a 1px token border,
/// no shadow, its rows separated by 1px dividers that start at the common
/// start line (16). Never a box around each row.
class GroupedSurface extends StatelessWidget {
  const GroupedSurface({
    super.key,
    required this.children,
    this.dividerIndent = Gaps.screen,
  });
  final List<Widget> children;
  final double dividerIndent;

  @override
  Widget build(BuildContext context) => Container(
    decoration: BoxDecoration(
      color: FleetoraColors.surface,
      borderRadius: BorderRadius.circular(FleetoraRadius.card),
    ),
    // The border on top, so rows with their own background never hide it.
    foregroundDecoration: BoxDecoration(
      borderRadius: BorderRadius.circular(FleetoraRadius.card),
      border: Border.all(color: FleetoraColors.border),
    ),
    child: ClipRRect(
      borderRadius: BorderRadius.circular(FleetoraRadius.card),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (final (index, child) in children.indexed) ...[
            if (index > 0)
              Divider(
                height: 1,
                thickness: 1,
                indent: dividerIndent,
                color: FleetoraColors.border,
              ),
            child,
          ],
        ],
      ),
    ),
  );
}

/// A small section label above a grouped surface, with an optional text
/// action at the end ("عرض الكل").
class SectionHeader extends StatelessWidget {
  const SectionHeader({
    super.key,
    required this.title,
    this.action,
    this.padding = const EdgeInsetsDirectional.fromSTEB(4, 24, 0, 8),
  });
  final String title;
  final Widget? action;
  final EdgeInsetsGeometry padding;

  @override
  Widget build(BuildContext context) {
    final action = this.action;
    return Padding(
      padding: padding,
      child: Row(
        children: [
          Expanded(
            child: Semantics(
              header: true,
              container: true,
              child: Text(
                title,
                style: Theme.of(context).textTheme.titleSmall
                    ?.copyWith(color: FleetoraColors.navy),
              ),
            ),
          ),
          ?action,
        ],
      ),
    );
  }
}

/// The 8dp dot of a status, in its tone color. Decorative: the text beside it
/// is the meaning (never color alone).
class StatusDot extends StatelessWidget {
  const StatusDot({super.key, required this.status, this.size = 8});
  final String status;
  final double size;

  @override
  Widget build(BuildContext context) => ExcludeSemantics(
    child: Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        color: FleetoraColors.toneColors(statusTone(status)).foreground,
        shape: BoxShape.circle,
      ),
    ),
  );
}

/// A status as a dot plus its text (12 semibold, the tone's text color),
/// read as "الحالة: …" / "Status: …".
class StatusLine extends StatelessWidget {
  const StatusLine({
    super.key,
    required this.status,
    required this.label,
    this.semanticsKey = 'a11y_status',
  });
  final String status;
  final String label;

  /// Copy key of the announcement ("a11y_status", "a11y_outcome").
  final String semanticsKey;

  @override
  Widget build(BuildContext context) => Semantics(
    label: context.tr(semanticsKey).replaceAll('VALUE', label),
    excludeSemantics: true,
    child: Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        StatusDot(status: status),
        const SizedBox(width: 8),
        Flexible(
          child: Text(
            label,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: Theme.of(context).textTheme.labelMedium?.copyWith(
              color: FleetoraColors.toneColors(statusTone(status)).foreground,
            ),
          ),
        ),
      ],
    ),
  );
}

/// Tabular figures for numbers, money, times and tracking numbers.
const tabular = [FontFeature.tabularFigures()];

/// One row of a grouped surface built lazily (a paged list): the white
/// background and side borders, the rounded top on the first row, the
/// rounded bottom on the last and a 1px divider above every other row, so
/// the list reads as ONE surface.
class GroupedRowFrame extends StatelessWidget {
  const GroupedRowFrame({
    super.key,
    required this.first,
    required this.last,
    required this.child,
  });
  final bool first;
  final bool last;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    const radius = Radius.circular(FleetoraRadius.card);
    const side = BorderSide(color: FleetoraColors.border);
    return DecoratedBox(
      decoration: BoxDecoration(
        color: FleetoraColors.surface,
        borderRadius: BorderRadius.vertical(
          top: first ? radius : Radius.zero,
          bottom: last ? radius : Radius.zero,
        ),
        border: Border(
          left: side,
          right: side,
          top: first ? side : BorderSide.none,
          bottom: last ? side : BorderSide.none,
        ),
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.vertical(
          top: first ? radius : Radius.zero,
          bottom: last ? radius : Radius.zero,
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (!first)
              const Divider(
                height: 1,
                thickness: 1,
                indent: 16,
                color: FleetoraColors.border,
              ),
            child,
          ],
        ),
      ),
    );
  }
}

/// Static placeholder rows in one grouped surface while a list loads, in a
/// polite live region ("جارٍ تحميل…"); never a spinner.
class RowSkeletons extends StatelessWidget {
  const RowSkeletons({super.key, required this.label, this.count = 4});
  final String label;
  final int count;

  @override
  Widget build(BuildContext context) => Semantics(
    liveRegion: true,
    label: label,
    excludeSemantics: true,
    child: GroupedSurface(
      children: [
        for (var i = 0; i < count; i++)
          const Padding(
            padding: EdgeInsetsDirectional.fromSTEB(16, 16, 16, 16),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                _Bar(width: 8, height: 8, round: true),
                SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      _Bar(width: 160, height: 14),
                      SizedBox(height: 8),
                      _Bar(width: 220, height: 12),
                    ],
                  ),
                ),
              ],
            ),
          ),
      ],
    ),
  );
}

class _Bar extends StatelessWidget {
  const _Bar({required this.width, required this.height, this.round = false});
  final double width;
  final double height;
  final bool round;

  @override
  Widget build(BuildContext context) => Container(
    width: width,
    height: height,
    constraints: BoxConstraints(maxWidth: width),
    decoration: BoxDecoration(
      color: FleetoraColors.primarySubtle,
      borderRadius: BorderRadius.circular(round ? height : 4),
    ),
  );
}
