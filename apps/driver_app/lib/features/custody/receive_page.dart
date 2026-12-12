import 'dart:async';

import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/localization/copy.dart';
import '../../core/errors/failure_message.dart';
import '../../core/session/driver_session.dart';
import '../../core/widgets/feedback.dart';
import '../../core/widgets/layout.dart';
import '../../core/widgets/offline_strip.dart';
import '../../core/widgets/surfaces.dart';
import '../tasks/parcel_number.dart';
import '../tasks/task_summary.dart';
import '../tasks/tasks_list_controller.dart';
import 'data/custody_repository.dart';
import 'pending_custody.dart';
import 'scan_source.dart';
import 'tracking_input.dart';

/// One line of the receive list: a listed parcel or a number added by hand.
class _Row {
  _Row({
    required this.key,
    required this.number,
    this.parcel,
    required this.source,
  });

  /// [trackingKey] of the number: compared, de-duplicated and sent.
  final String key;

  /// The number as shown: the stored one for a listed parcel.
  String number;
  PendingParcel? parcel;

  /// The [ScanSource.wire] it was added with (listed parcels: MANUAL).
  final String source;
  bool selected = false;
  CustodyResult? result;

  /// Confirmed now or before: the driver holds it, nothing to select.
  bool get done => result?.held ?? false;
}

/// Receive parcels ("استلام الطرود", OD-233, DESIGN_SYSTEM_MOBILE §16): a
/// tracking number field with an Add button (LTR, number keyboard with a
/// letters switch for legacy `FL-` numbers, grouped 3-3-4 while typed, live
/// length and Luhn check), the parcels waiting for this driver's receipt as
/// selectable cards with Select all, and a docked ActionBar "تأكيد استلام
/// (N)" that confirms through the ConfirmDialog. After a confirmation each
/// card shows its result with an icon and text; failed cards stay selected
/// for a retry. Nothing is stored on the phone (OD-161).
class ReceivePage extends ConsumerStatefulWidget {
  const ReceivePage({super.key, this.initialNumber});

  /// Prefills the field (from the CUSTODY_REQUIRED dialog).
  final String? initialNumber;

  @override
  ConsumerState<ReceivePage> createState() => _ReceivePageState();
}

class _ReceivePageState extends ConsumerState<ReceivePage> {
  final _field = TextEditingController();
  final _focus = FocusNode();
  final _rows = <_Row>[];
  bool _letters = false;
  bool _duplicate = false;
  String? _requestError;
  ({int confirmed, int failed})? _summary;

  @override
  void initState() {
    super.initState();
    final initial = widget.initialNumber;
    if (initial != null && initial.isNotEmpty) {
      final value = const TrackingNumberFormatter().formatEditUpdate(
        TextEditingValue.empty,
        TextEditingValue(text: initial),
      );
      _field.value = value.copyWith(
        selection: TextSelection.collapsed(offset: value.text.length),
      );
      _letters = !RegExp(r'^\d*$').hasMatch(trackingKey(initial));
    }
    _field.addListener(() {
      if (_duplicate) setState(() => _duplicate = false);
    });
    ref.listenManual(pendingCustodyProvider, (_, next) {
      // Only a finished read: while it reloads, the previous list (which may
      // still hold a parcel just confirmed) must not reset any result.
      if (next.isLoading || !next.hasValue || !mounted) return;
      setState(() => _merge(next.requireValue));
    }, fireImmediately: true);
  }

  @override
  void dispose() {
    _field.dispose();
    _focus.dispose();
    super.dispose();
  }

  /// Adds listed parcels not shown yet and refreshes the revision of those
  /// shown. Rows are never removed while the screen is open, so a result
  /// stays visible after its parcel leaves the list.
  void _merge(PendingCustody pending) {
    for (final parcel in pending.items) {
      final key = parcel.key;
      if (key == null) continue;
      final row = _find(key);
      if (row == null) {
        _rows.add(
          _Row(
            key: key,
            number: parcel.trackingNumber!,
            parcel: parcel,
            source: const ManualScanSource().wire,
          ),
        );
      } else {
        row
          ..parcel = parcel
          ..number = parcel.trackingNumber!;
        // A parcel the server lists again is not held: its old result is stale.
        if (row.done) row.result = null;
      }
    }
  }

  _Row? _find(String key) {
    for (final row in _rows) {
      if (row.key == key) return row;
    }
    return null;
  }

  List<_Row> get _selectable => [
    for (final row in _rows)
      if (!row.done) row,
  ];
  List<_Row> get _selected => [
    for (final row in _rows)
      if (row.selected && !row.done) row,
  ];

  /// Add: a listed parcel is selected; any other valid number is added by
  /// hand (the server decides). A number already in the list is refused.
  void _add({String? text, ScanSource source = const ManualScanSource()}) {
    final check = checkTrackingInput(text ?? _field.text);
    if (check.state != TrackingInputState.valid) return;
    final existing = _find(check.key);
    if (existing != null &&
        (existing.selected || existing.done || existing.parcel == null)) {
      setState(() => _duplicate = true);
      return;
    }
    setState(() {
      if (existing != null) {
        existing.selected = true;
      } else {
        _rows.insert(
          0,
          _Row(key: check.key, number: check.key, source: source.wire)
            ..selected = true,
        );
      }
      if (text == null) _field.clear();
      _duplicate = false;
    });
  }

  Future<void> _scan(ScanSource source) async {
    final read = await source.read(context);
    if (!mounted || read == null) return;
    final check = checkTrackingInput(read);
    if (check.state != TrackingInputState.valid) {
      // A scanned value that fails the checks goes to the field to be seen.
      _field.text = read;
      return;
    }
    _add(text: read, source: source);
  }

  /// Sends the selected numbers, one request per source (at most 25 items
  /// each, DRIVER_API_V1 §10.4), and shows each result on its card.
  Future<void> _confirm() async {
    final selected = _selected;
    if (selected.isEmpty) return;
    setState(() {
      _requestError = null;
      _summary = null;
    });
    final repository = ref.read(custodyRepositoryProvider);
    final bySource = <String, List<_Row>>{};
    for (final row in selected) {
      (bySource[row.source] ??= []).add(row);
    }
    var confirmed = 0, failed = 0;
    try {
      for (final MapEntry(key: source, value: rows) in bySource.entries) {
        final results = await repository.confirm([
          for (final row in rows)
            CustodyRequestItem(
              row.parcel?.trackingNumber ?? row.key,
              revision: row.parcel?.revision,
            ),
        ], source: source);
        if (!mounted) return;
        setState(() {
          for (var i = 0; i < rows.length && i < results.length; i++) {
            final row = rows[i];
            row.result = results[i].result;
            if (row.done) {
              row.selected = false;
              if (results[i].result == CustodyResult.confirmed) confirmed++;
            } else {
              failed++;
            }
          }
        });
      }
    } on ApiFailure catch (failure) {
      if (failure.code == 'DRIVER_SUSPENDED' ||
          failure.code == 'DRIVER_OFFBOARDED') {
        unawaited(ref.read(sessionProvider.notifier).refreshIdentity());
      }
      if (mounted) {
        setState(
          () => _requestError =
              '${failureMessage(failure, context.tr)} ${context.tr('custody_failedRequest')}',
        );
      }
    } finally {
      if (mounted && (confirmed > 0 || failed > 0)) {
        setState(() => _summary = (confirmed: confirmed, failed: failed));
        // Tasks, counts and the strip follow the server.
        ref
          ..invalidate(pendingCustodyProvider)
          ..invalidate(tasksListProvider)
          ..invalidate(taskSummaryProvider);
        if (confirmed > 0) {
          showToast(
            context,
            message: context
                .tr('custody_done')
                .replaceAll('COUNT', '$confirmed'),
            dismissLabel: context.tr('close'),
            tone: StatusTone.success,
          );
        }
      }
    }
  }

  void _toggleAll(bool select) => setState(() {
    for (final row in _selectable) {
      row.selected = select;
    }
  });

  @override
  Widget build(BuildContext context) {
    final pending = ref.watch(pendingCustodyProvider);
    final scanner = ref.watch(cameraScanSourceProvider);
    final selected = _selected.length;
    final summary = _summary;
    final error = _requestError;
    return Scaffold(
      appBar: LightAppBar(title: context.tr('custody_title')),
      bottomNavigationBar: ActionBar(
        primary: ActionSpec(
          label: context.tr('custody_confirm').replaceAll('COUNT', '$selected'),
          icon: Icons.inventory_2_outlined,
          disabledReason: selected == 0
              ? context.tr('custody_noneSelected')
              : null,
          onPressed: _confirm,
          confirmation: ConfirmationSpec(
            title: context.tr('custody_confirmTitle'),
            consequence: context
                .tr('custody_confirmConsequence')
                .replaceAll('COUNT', '$selected'),
            confirmLabel: context.tr('custody_confirmTitle'),
            cancelLabel: context.tr('cancel'),
            errorText: (_) => context.tr('error_server'),
          ),
        ),
      ),
      body: Column(
        children: [
          const OfflineStrip(),
          Expanded(
            child: RefreshIndicator(
              onRefresh: () => ref.refresh(pendingCustodyProvider.future),
              child: ListView(
                key: const Key('custody.list'),
                padding: const EdgeInsets.fromLTRB(
                  Gaps.screen,
                  Gaps.screen,
                  Gaps.screen,
                  Gaps.screen,
                ),
                children: [
                  _EntryCard(
                    controller: _field,
                    focus: _focus,
                    letters: _letters,
                    duplicate: _duplicate,
                    onToggleKeyboard: () {
                      setState(() => _letters = !_letters);
                      // Shows the other keyboard at once.
                      _focus.unfocus();
                      WidgetsBinding.instance.addPostFrameCallback(
                        (_) => _focus.requestFocus(),
                      );
                    },
                    onAdd: _add,
                    onScan: scanner == null ? null : () => _scan(scanner),
                  ),
                  if (summary != null) ...[
                    const SizedBox(height: Gaps.cards),
                    NoticeBox(
                      key: const Key('custody.summary'),
                      message: context
                          .tr('custody_summary')
                          .replaceAll('CONFIRMED', '${summary.confirmed}')
                          .replaceAll('FAILED', '${summary.failed}'),
                      tone: summary.failed == 0
                          ? StatusTone.success
                          : StatusTone.warning,
                      icon: summary.failed == 0
                          ? Icons.check_circle_outlined
                          : Icons.report_outlined,
                    ),
                  ],
                  if (error != null) ...[
                    const SizedBox(height: Gaps.cards),
                    NoticeBox(
                      key: const Key('custody.requestError'),
                      message: error,
                      tone: StatusTone.danger,
                      icon: Icons.error_outlined,
                    ),
                  ],
                  SectionHeader(title: context.tr('custody_pending')),
                  ..._list(context, pending),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }

  List<Widget> _list(BuildContext context, AsyncValue<PendingCustody> pending) {
    if (_rows.isEmpty) {
      return [
        switch (pending) {
          AsyncError(:final error) => ErrorView(
            error: error,
            onRetry: () => ref.invalidate(pendingCustodyProvider),
          ),
          AsyncData() => EmptyState(
            title: context.tr('custody_empty'),
            hint: context.tr('custody_emptyHint'),
          ),
          _ => LoadingState(label: context.tr('custody_loading')),
        },
      ];
    }
    final selectable = _selectable;
    final selected = _selected.length;
    return [
      GroupedSurface(
        children: [
          if (selectable.isNotEmpty)
            _SelectAll(
              value: selected == 0
                  ? false
                  : selected == selectable.length
                  ? true
                  : null,
              count: selected,
              total: selectable.length,
              onChanged: (all) => _toggleAll(all),
            ),
          for (final row in _rows)
            _ParcelCard(
              key: ValueKey('custody.row.${row.key}'),
              row: row,
              onToggle: row.done
                  ? null
                  : () => setState(() => row.selected = !row.selected),
              onRemove: row.parcel == null && !row.done
                  ? () => setState(() => _rows.remove(row))
                  : null,
            ),
        ],
      ),
    ];
  }
}

/// The tracking number field, its one-line check and Add (and Scan, only
/// when a camera scanner is plugged into [cameraScanSourceProvider]).
class _EntryCard extends StatelessWidget {
  const _EntryCard({
    required this.controller,
    required this.focus,
    required this.letters,
    required this.duplicate,
    required this.onToggleKeyboard,
    required this.onAdd,
    required this.onScan,
  });
  final TextEditingController controller;
  final FocusNode focus;
  final bool letters;
  final bool duplicate;
  final VoidCallback onToggleKeyboard;
  final void Function() onAdd;
  final VoidCallback? onScan;

  @override
  Widget build(BuildContext context) => SectionCard(
    children: [
      ValueListenableBuilder<TextEditingValue>(
        valueListenable: controller,
        builder: (context, value, _) {
          final check = checkTrackingInput(value.text);
          final (message, tone) = duplicate
              ? (context.tr('custody_duplicate'), StatusTone.warning)
              : switch (check.state) {
                  TrackingInputState.empty => (null, StatusTone.neutral),
                  TrackingInputState.incomplete when check.legacy => (
                    context.tr('custody_legacyIncomplete'),
                    StatusTone.neutral,
                  ),
                  TrackingInputState.incomplete => (
                    context
                        .tr('custody_digits')
                        .replaceAll('COUNT', '${check.digits}'),
                    StatusTone.neutral,
                  ),
                  TrackingInputState.invalid => (
                    context.tr('custody_invalid'),
                    StatusTone.danger,
                  ),
                  TrackingInputState.valid => (
                    context.tr('custody_ready'),
                    StatusTone.success,
                  ),
                };
          final valid = check.state == TrackingInputState.valid;
          // Add sits beside the field at normal text size; from 130% it
          // moves under it, full width, so the number is never cut.
          final beside =
              MediaQuery.textScalerOf(context).scale(16) <= 16 * 1.15;
          final add = FleetoraButton(
            key: const Key('custody.add'),
            label: context.tr('custody_add'),
            icon: Icons.add_outlined,
            variant: FleetoraButtonVariant.navy,
            expand: !beside,
            onPressed: valid ? onAdd : null,
          );
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    child: TextField(
                      key: const Key('custody.field'),
                      controller: controller,
                      focusNode: focus,
                      textDirection: TextDirection.ltr,
                      keyboardType: letters
                          ? TextInputType.visiblePassword
                          : TextInputType.number,
                      textCapitalization: TextCapitalization.characters,
                      autocorrect: false,
                      enableSuggestions: false,
                      inputFormatters: const [TrackingNumberFormatter()],
                      textInputAction: TextInputAction.done,
                      onSubmitted: (_) {
                        if (valid) onAdd();
                      },
                      style: Theme.of(context).textTheme.bodyLarge?.copyWith(
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                      decoration: InputDecoration(
                        labelText: context.tr('tasks_tracking'),
                        hintText: ltrIsolate(context.tr('custody_numberHint')),
                        // Read and aligned like the number it stands for.
                        hintTextDirection: TextDirection.ltr,
                        hintMaxLines: 1,
                        suffixIcon: IconButton(
                          key: const Key('custody.keyboard'),
                          tooltip: context.tr(
                            letters
                                ? 'custody_keyboardDigits'
                                : 'custody_keyboardLetters',
                          ),
                          icon: Icon(
                            letters
                                ? Icons.dialpad_outlined
                                : Icons.keyboard_outlined,
                          ),
                          onPressed: onToggleKeyboard,
                        ),
                      ),
                    ),
                  ),
                  if (beside) ...[
                    const SizedBox(width: 8),
                    Padding(padding: const EdgeInsets.only(top: 4), child: add),
                  ],
                ],
              ),
              const SizedBox(height: 8),
              // One line under the field, announced when it changes.
              _CheckLine(
                key: const Key('custody.check'),
                message: message,
                tone: tone,
              ),
              const SizedBox(height: 8),
              if (!beside) ...[const SizedBox(height: 8), add],
              if (onScan != null) ...[
                const SizedBox(height: 8),
                FleetoraButton(
                  key: const Key('custody.scan'),
                  label: context.tr('custody_scan'),
                  icon: Icons.qr_code_scanner_outlined,
                  variant: FleetoraButtonVariant.outline,
                  expand: true,
                  onPressed: onScan,
                ),
              ],
            ],
          );
        },
      ),
    ],
  );
}

class _CheckLine extends StatelessWidget {
  const _CheckLine({super.key, required this.message, required this.tone});
  final String? message;
  final StatusTone tone;

  @override
  Widget build(BuildContext context) {
    final message = this.message;
    if (message == null) return const SizedBox.shrink();
    final color = tone == StatusTone.neutral
        ? FleetoraColors.mutedForeground
        : FleetoraColors.toneColors(tone).foreground;
    final icon = switch (tone) {
      StatusTone.success => Icons.check_circle_outlined,
      StatusTone.danger => Icons.error_outlined,
      StatusTone.warning => Icons.report_outlined,
      _ => Icons.info_outlined,
    };
    return Semantics(
      liveRegion: true,
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          ExcludeSemantics(child: Icon(icon, size: 16, color: color)),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              message,
              style: Theme.of(context).textTheme.bodySmall
                  ?.copyWith(color: color),
            ),
          ),
        ],
      ),
    );
  }
}

class _SelectAll extends StatelessWidget {
  const _SelectAll({
    required this.value,
    required this.count,
    required this.total,
    required this.onChanged,
  });
  final bool? value;
  final int count;
  final int total;
  final ValueChanged<bool> onChanged;

  @override
  Widget build(BuildContext context) {
    final muted = Theme.of(context).textTheme.bodySmall
        ?.copyWith(color: FleetoraColors.mutedForeground);
    void toggle() => onChanged(value != true);
    return Padding(
      padding: const EdgeInsetsDirectional.only(start: 4, end: 8),
      child: MergeSemantics(
        child: InkWell(
          key: const Key('custody.selectAll'),
          onTap: toggle,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 48),
            child: Row(
              children: [
                Checkbox(
                  tristate: true,
                  value: value,
                  onChanged: (_) => toggle(),
                ),
                Expanded(child: Text(context.tr('custody_selectAll'))),
                const SizedBox(width: 8),
                Flexible(
                  child: Text(
                    context
                        .tr('custody_selected')
                        .replaceAll('COUNT', '$count')
                        .replaceAll('TOTAL', '$total'),
                    key: const Key('custody.selectedCount'),
                    style: muted,
                    textAlign: TextAlign.end,
                  ),
                ),
                const SizedBox(width: 8),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// One compact card: the checkbox (or a held mark), the tracking number
/// (LTR, 3-3-4), the recipient, locality · area and, after a confirmation,
/// the result with an icon and text. One TalkBack stop with its checked state.
class _ParcelCard extends StatelessWidget {
  const _ParcelCard({
    super.key,
    required this.row,
    required this.onToggle,
    required this.onRemove,
  });
  final _Row row;
  final VoidCallback? onToggle;
  final VoidCallback? onRemove;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final muted = text.bodySmall?.copyWith(
      color: FleetoraColors.mutedForeground,
    );
    final parcel = row.parcel;
    final place = [
      parcel?.destinationLocality,
      parcel?.destinationArea,
    ].whereType<String>().where((part) => part.trim().isNotEmpty).join(' · ');
    final result = row.result;
    final number = trackingNumberText(row.number);
    final body = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        // The whole number on one line: scaled down, never wrapped or cut.
        FittedBox(
          fit: BoxFit.scaleDown,
          alignment: AlignmentDirectional.centerStart,
          child: Text(
            number,
            maxLines: 1,
            softWrap: false,
            textDirection: TextDirection.ltr,
            semanticsLabel: number.split('').join(' '),
            style: text.titleSmall?.copyWith(
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
          ),
        ),
        if (parcel?.recipientName case final name? when name.isNotEmpty)
          Text(
            name,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: text.bodyMedium,
          ),
        if (place.isNotEmpty)
          Text(
            place,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: muted,
          ),
        if (parcel == null) Text(context.tr('custody_manual'), style: muted),
        if (result != null) ...[
          const SizedBox(height: 4),
          _ResultLine(result: result),
        ],
      ],
    );
    return Material(
      color: FleetoraColors.surface,
      child: Row(
        children: [
          Expanded(
            child: MergeSemantics(
              child: InkWell(
                onTap: onToggle,
                child: Padding(
                  padding: const EdgeInsetsDirectional.fromSTEB(4, 8, 8, 8),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      if (row.done)
                        SizedBox(
                          width: 48,
                          height: 48,
                          child: Icon(
                            Icons.check_circle_outlined,
                            color: FleetoraColors.success.foreground,
                          ),
                        )
                      else
                        Checkbox(
                          value: row.selected,
                          onChanged: (_) => onToggle?.call(),
                        ),
                      const SizedBox(width: 4),
                      Expanded(
                        child: Padding(
                          padding: const EdgeInsets.symmetric(vertical: 4),
                          child: body,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
          if (onRemove != null)
            IconButton(
              key: Key('custody.remove.${row.key}'),
              tooltip: context.tr('custody_remove'),
              icon: const Icon(Icons.close_outlined),
              onPressed: onRemove,
            ),
        ],
      ),
    );
  }
}

/// A result as icon plus text, never color alone; read "Result: …".
class _ResultLine extends StatelessWidget {
  const _ResultLine({required this.result});
  final CustodyResult result;

  @override
  Widget build(BuildContext context) {
    final (tone, icon) = switch (result) {
      CustodyResult.confirmed || CustodyResult.alreadyConfirmed => (
        StatusTone.success,
        Icons.check_circle_outlined,
      ),
      CustodyResult.notReady || CustodyResult.revisionConflict => (
        StatusTone.warning,
        Icons.report_outlined,
      ),
      CustodyResult.notFoundOrNotYours ||
      CustodyResult.invalidNumber => (StatusTone.danger, Icons.error_outlined),
    };
    final color = FleetoraColors.toneColors(tone).foreground;
    final label = context.tr('custody_result_${result.wire}');
    return Row(
      key: Key('custody.result.${result.wire}'),
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        ExcludeSemantics(child: Icon(icon, size: 16, color: color)),
        const SizedBox(width: 4),
        Expanded(
          child: Text(
            label,
            semanticsLabel: context
                .tr('custody_resultLabel')
                .replaceAll('RESULT', label),
            style: Theme.of(context).textTheme.bodySmall
                ?.copyWith(color: color, fontWeight: FontWeight.w600),
          ),
        ),
      ],
    );
  }
}
