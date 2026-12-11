import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../app/localization/copy.dart';
import '../../core/errors/failure_message.dart';
import 'parcel_number.dart';
import 'data/task.dart';
import 'data/tasks_repository.dart';

/// The driver actions of DRIVER_API_V1 §3.3.
enum DriverAction { startDelivery, delivered, failed }

/// Which actions Task details offers (DESIGN_SYSTEM_MOBILE.md §8.2, §4 of the
/// contract): one primary per status, Record failed delivery as secondary for
/// OUT_FOR_DELIVERY. With an amount to collect, Confirm delivery collects it
/// (OD-160, replacing OD-132). A suspended driver gets none (OD-118).
class TaskActionPlan {
  const TaskActionPlan(this.primary, {this.secondary});
  final DriverAction primary;
  final DriverAction? secondary;
}

TaskActionPlan? actionPlanFor(Task task, {required bool suspended}) {
  if (suspended) return null;
  return switch (task.status) {
    'ASSIGNED' ||
    'FAILED_DELIVERY' => const TaskActionPlan(DriverAction.startDelivery),
    'OUT_FOR_DELIVERY' => const TaskActionPlan(
      DriverAction.delivered,
      secondary: DriverAction.failed,
    ),
    _ => null,
  };
}

/// What the screen does after a refused or uncertain write.
class ActionFailure {
  const ActionFailure({
    required this.messageKey,
    this.retryAfterSeconds,
    this.reload = false,
    this.refreshIdentity = false,
    this.refreshList = false,
    this.codNotEnabled = false,
    this.custodyRequired = false,
  });

  /// Copy key of the error, never the server's message.
  final String messageKey;
  final int? retryAfterSeconds;

  /// Reload the parcel and show what changed before any retry.
  final bool reload;

  /// Re-read `/driver/auth/me` (suspension, offboarding).
  final bool refreshIdentity;
  final bool refreshList;

  /// 409 `COD_REQUIRED` with the full body: COD delivery is off for the
  /// company (OD-147). Confirm delivery stays disabled; no retry.
  final bool codNotEnabled;

  /// 409 `CUSTODY_REQUIRED` (DRIVER_API_V1 §10.5, OD-233): the company needs
  /// the receipt confirmed first; the screen offers Receive parcel.
  final bool custodyRequired;
}

/// True when a write's outcome is unknown: the request may have been saved.
/// A COD delivery retries these with the same idempotency key (OD-160).
bool isUncertainOutcome(Object error) =>
    error is! ApiFailure ||
    (error.code == null &&
        (error.kind == FailureKind.network ||
            error.kind == FailureKind.server ||
            error.kind == FailureKind.invalidResponse));

/// Next step for each machine code (DRIVER_API_V1 §5) and failure kind.
ActionFailure actionFailureOf(Object error) {
  if (error is! ApiFailure) {
    // Unknown outcome: compare with the server before offering a retry.
    return const ActionFailure(
      messageKey: 'action_unknownOutcome',
      reload: true,
    );
  }
  return switch (error.code) {
    'REVISION_CONFLICT' => const ActionFailure(
      messageKey: 'action_changedReloaded',
      reload: true,
      refreshList: true,
    ),
    'INVALID_TRANSITION' => const ActionFailure(
      messageKey: 'error_invalidTransition',
      reload: true,
      refreshList: true,
    ),
    'CUSTODY_REQUIRED' => const ActionFailure(
      messageKey: 'custody_required',
      custodyRequired: true,
    ),
    // OD-236: the server refused the proof; a new attempt starts over.
    'PROOF_REQUIRED' || 'PROOF_INVALID' => const ActionFailure(
      messageKey: 'proof_rejected',
      reload: true,
    ),
    'COD_REQUIRED' => const ActionFailure(
      messageKey: 'error_codNotEnabled',
      codNotEnabled: true,
    ),
    // OD-160: the parcel is reloaded; its new amount is shown.
    'AMOUNT_MISMATCH' => const ActionFailure(
      messageKey: 'action_amountChanged',
      reload: true,
    ),
    'COLLECTION_EXISTS' => const ActionFailure(
      messageKey: 'action_collectionExists',
      reload: true,
      refreshList: true,
    ),
    'IDEMPOTENCY_KEY_REUSED' => const ActionFailure(
      messageKey: 'action_requestReused',
      reload: true,
    ),
    'PARCEL_NOT_FOUND' => const ActionFailure(
      messageKey: 'error_parcelNotFound',
      reload: true,
      refreshList: true,
    ),
    'DRIVER_SUSPENDED' => const ActionFailure(
      messageKey: 'error_driverSuspended',
      refreshIdentity: true,
    ),
    'DRIVER_OFFBOARDED' => const ActionFailure(
      messageKey: 'error_driverOffboarded',
      refreshIdentity: true,
    ),
    _ => switch (error.kind) {
      // The request may or may not have reached the server.
      FailureKind.network ||
      FailureKind.server ||
      FailureKind.invalidResponse => const ActionFailure(
        messageKey: 'action_unknownOutcome',
        reload: true,
      ),
      FailureKind.rateLimited => ActionFailure(
        messageKey: failureMessageKey(error),
        retryAfterSeconds: error.retryAfterSeconds,
      ),
      FailureKind.conflict => const ActionFailure(
        messageKey: 'error_conflict',
        reload: true,
        refreshList: true,
      ),
      _ => ActionFailure(messageKey: failureMessageKey(error)),
    },
  };
}

/// Copy for [failure]; `SECONDS` is filled for a 429 with Retry-After.
String actionFailureText(ActionFailure failure, String Function(String) tr) {
  final text = tr(failure.messageKey);
  final seconds = failure.retryAfterSeconds;
  return seconds == null ? text : text.replaceAll('SECONDS', '$seconds');
}

/// The reason sheet of Record failed delivery; it is the action's confirmation
/// (OD-133). [onSubmit] receives the OD-120 reason and the trimmed note; the
/// sheet stays open and pending until it completes, then closes.
Future<void> showFailedDeliverySheet(
  BuildContext context, {
  required String? trackingNumber,
  required Future<void> Function(String reason, String? note) onSubmit,
}) => showModalBottomSheet<void>(
  context: context,
  isScrollControlled: true,
  useSafeArea: true,
  showDragHandle: true,
  builder: (_) =>
      _FailedDeliverySheet(trackingNumber: trackingNumber, onSubmit: onSubmit),
);

class _FailedDeliverySheet extends StatefulWidget {
  const _FailedDeliverySheet({
    required this.trackingNumber,
    required this.onSubmit,
  });
  final String? trackingNumber;
  final Future<void> Function(String reason, String? note) onSubmit;
  @override
  State<_FailedDeliverySheet> createState() => _FailedDeliverySheetState();
}

class _FailedDeliverySheetState extends State<_FailedDeliverySheet> {
  String? _reason;
  bool _pending = false;
  final _note = TextEditingController();

  Future<void> _submit() async {
    final note = _note.text.trim();
    setState(() => _pending = true);
    try {
      await widget.onSubmit(_reason!, note.isEmpty ? null : note);
    } finally {
      if (mounted) Navigator.of(context).pop();
    }
  }

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  bool get _noteRequired => _reason == 'OTHER';
  bool get _valid =>
      _reason != null && (!_noteRequired || _note.text.trim().isNotEmpty);

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return PopScope(
      canPop: !_pending,
      child: Padding(
        padding: EdgeInsets.only(
          bottom: MediaQuery.viewInsetsOf(context).bottom,
        ),
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Semantics(
                header: true,
                child: Text(
                  context.tr('action_failedTitle'),
                  style: text.titleMedium,
                ),
              ),
              if (parcelNumberLine(widget.trackingNumber, context.tr)
                  case final line?) ...[
                const SizedBox(height: 4),
                Text(line, style: text.bodyMedium),
              ],
              const SizedBox(height: 4),
              Text(
                context.tr('action_failedConsequence'),
                style: text.bodyMedium,
              ),
              const SizedBox(height: 8),
              RadioGroup<String>(
                groupValue: _reason,
                onChanged: (value) {
                  if (!_pending) setState(() => _reason = value);
                },
                child: Column(
                  children: [
                    for (final reason in failureReasons)
                      RadioListTile<String>(
                        key: Key('failReason.$reason'),
                        value: reason,
                        contentPadding: EdgeInsets.zero,
                        title: Text(
                          context.tr(
                            reason == 'OTHER'
                                ? 'action_reasonOtherNoteRequired'
                                : 'reason_$reason',
                          ),
                        ),
                      ),
                  ],
                ),
              ),
              const SizedBox(height: 8),
              TextField(
                key: const Key('failReason.note'),
                controller: _note,
                enabled: !_pending,
                maxLines: 3,
                minLines: 1,
                maxLength: maxActionNoteLength,
                maxLengthEnforcement: MaxLengthEnforcement.enforced,
                onChanged: (_) => setState(() {}),
                decoration: InputDecoration(
                  labelText: context.tr(
                    _noteRequired
                        ? 'action_noteRequired'
                        : 'action_noteOptional',
                  ),
                  errorText: _noteRequired && _note.text.trim().isEmpty
                      ? context.tr('action_noteRequiredError')
                      : null,
                ),
              ),
              const SizedBox(height: 16),
              FleetoraButton(
                label: context.tr('cancel'),
                expand: true,
                autofocus: true,
                onPressed: _pending ? null : () => Navigator.of(context).pop(),
              ),
              const SizedBox(height: 12),
              FleetoraButton(
                key: const Key('failReason.submit'),
                label: context.tr('action_failed'),
                variant: FleetoraButtonVariant.primary,
                expand: true,
                pending: _pending,
                onPressed: _valid && !_pending ? _submit : null,
              ),
            ],
          ),
        ),
      ),
    );
  }
}
