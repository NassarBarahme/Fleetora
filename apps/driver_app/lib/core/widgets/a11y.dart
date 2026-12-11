import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';

import '../../app/localization/copy.dart';

/// Screen-reader helpers (DESIGN_SYSTEM_MOBILE.md §10.7). The visible text
/// never changes; only what TalkBack reads.

/// [value] read one character at a time, in its left-to-right order: every
/// character is separated by a space, so "100 000 0007" is read as
/// "1 0 0 0 0 0 0 0 0 7" in any TalkBack language, never as a number.
String spellOut(String value) =>
    value.split('').where((c) => c.trim().isNotEmpty).join(' ');

/// "رقم التتبع 1 0 0 …" / "Tracking number 1 0 0 …" for a tracking number as
/// the server sends it (OD-27 display grouping is only visual).
String trackingNumberSemantics(BuildContext context, String trackingNumber) =>
    '${context.tr('tasks_tracking')} '
    '${spellOut(trackingNumberText(trackingNumber))}';

/// The amount as [formatMoney] shows it (OD-123), with the currency's name
/// instead of its sign or code: "117 شيكل" / "117 shekels", "5.250 دينار
/// أردني" / "5.250 Jordanian dinars". An unknown currency keeps its code.
String moneySemantics(BuildContext context, String amount, String currency) {
  final shown = formatMoney(amount, currency);
  final space = shown.lastIndexOf(' ');
  final number = space < 0 ? shown : shown.substring(0, space);
  final key = 'currency_$currency';
  final name = _currencies.contains(currency) ? context.tr(key) : currency;
  return '$number $name';
}

const _currencies = {'ILS', 'JOD', 'USD', 'EUR'};

/// What a badge names, read before its label.
enum BadgeKind { status, priority, outcome, account, sharing }

/// The outlined icon that goes with a status, priority or outcome, so a badge
/// is icon plus text, never color alone (OD-166).
IconData badgeIcon(String status) => switch (status) {
  'ASSIGNED' => Icons.assignment_outlined,
  'OUT_FOR_DELIVERY' => Icons.local_shipping_outlined,
  'FAILED_DELIVERY' || 'FAILED' => Icons.report_outlined,
  'DELIVERED' => Icons.check_circle_outlined,
  'URGENT' || 'HIGH' => Icons.flag_outlined,
  'CANCELLED' => Icons.block_outlined,
  _ => Icons.info_outlined,
};

/// [StatusBadge] with its icon, read as "الحالة: قيد التوصيل" / "Status: Out
/// for delivery": what the badge is about, then its text (OD-128).
class NamedBadge extends StatelessWidget {
  const NamedBadge({
    super.key,
    required this.kind,
    required this.status,
    required this.label,
    this.icon,
  });
  final BadgeKind kind;

  /// The tone key (`statusTone`): a shipment status, a priority or an
  /// outcome; the account and sharing badges pass a tone name.
  final String status;
  final String label;

  /// Defaults to [badgeIcon] of [status].
  final IconData? icon;

  @override
  Widget build(BuildContext context) => Semantics(
    label: context.tr('a11y_${kind.name}').replaceAll('VALUE', label),
    excludeSemantics: true,
    child: StatusBadge(
      status: status,
      label: label,
      icon: icon ?? badgeIcon(status),
    ),
  );
}
