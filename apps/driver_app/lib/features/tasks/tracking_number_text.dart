import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';

import '../../core/widgets/a11y.dart';

/// The tracking number on rows and cards (owner redesign task): a 10-digit
/// number grouped 3-3-4 (OD-27), never shortened; a long legacy number as its
/// first 7 characters, an ellipsis and its last 4 ("FL-D614…5C6D"). Details
/// show the full number.
String shortTrackingNumber(String value) {
  final grouped = trackingNumberText(value);
  if (grouped != value || value.length <= 12) return grouped;
  return '${value.substring(0, 7)}…${value.substring(value.length - 4)}';
}

/// [value] shortened to [keep] visible characters with "…" in the middle:
/// the start (the `FL-` prefix) and the end stay readable.
String middleEllipsis(String value, int keep) {
  if (keep >= value.length) return value;
  final tail = keep ~/ 2;
  return '${value.substring(0, keep - tail)}…'
      '${value.substring(value.length - tail)}';
}

/// The tracking number as a tertiary line on the task card (OD-153): small,
/// muted, tabular digits, LTR and always one line. The value and its format
/// are the web's (`trackingNumberText`, OD-27); only the display is shortened.
/// A 3-3-4 number fits whole; a long legacy number (`FL-` + 32 hex) loses its
/// middle, never its prefix or tail. The full number is what is announced,
/// and Task details shows it whole and copyable.
class TrackingNumberText extends StatelessWidget {
  const TrackingNumberText(
    this.trackingNumber, {
    super.key,
    this.textKey,
    this.alignment = AlignmentDirectional.centerStart,
    this.shrinkWrap = false,
  });
  final String trackingNumber;

  /// Where the line sits in its space (the card puts it at the end).
  final AlignmentGeometry alignment;

  /// As wide as the number (for a Wrap), instead of the whole line.
  final bool shrinkWrap;

  /// Key of the inner [Text], for tests.
  final Key? textKey;

  @override
  Widget build(BuildContext context) {
    final full = trackingNumberText(trackingNumber);
    final style = Theme.of(context).textTheme.bodySmall?.copyWith(
      color: FleetoraColors.mutedForeground,
      fontFeatures: const [FontFeature.tabularFigures()],
    );
    final scaler = MediaQuery.textScalerOf(context);
    return Semantics(
      // Read digit by digit, in left-to-right order.
      label: trackingNumberSemantics(context, trackingNumber),
      excludeSemantics: true,
      child: LayoutBuilder(
        builder: (context, constraints) {
          bool fits(String text) {
            final painter = TextPainter(
              text: TextSpan(text: text, style: style),
              textDirection: TextDirection.ltr,
              textScaler: scaler,
              maxLines: 1,
            )..layout();
            final width = painter.width;
            painter.dispose();
            return width <= constraints.maxWidth;
          }

          var shown = full;
          if (constraints.hasBoundedWidth && !fits(full)) {
            // Largest number of kept characters that still fits.
            var low = 1;
            var high = full.length - 1;
            while (low < high) {
              final mid = (low + high + 1) ~/ 2;
              if (fits(middleEllipsis(full, mid))) {
                low = mid;
              } else {
                high = mid - 1;
              }
            }
            shown = middleEllipsis(full, low);
          }
          return Align(
            alignment: alignment,
            widthFactor: shrinkWrap ? 1 : null,
            child: Text(
              shown,
              key: textKey,
              maxLines: 1,
              softWrap: false,
              overflow: TextOverflow.clip,
              textDirection: TextDirection.ltr,
              style: style,
            ),
          );
        },
      ),
    );
  }
}
