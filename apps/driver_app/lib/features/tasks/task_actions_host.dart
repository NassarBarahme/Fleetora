import 'dart:async';

import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../app/localization/copy.dart';
import '../../core/session/driver_session.dart';
import '../../core/widgets/a11y.dart';
import '../app_config/app_config.dart';
import '../custody/pending_custody.dart';
import '../history/history_controller.dart';
import '../proof/proof_page.dart';
import 'data/idempotency_key.dart';
import 'data/task.dart';
import 'data/tasks_repository.dart';
import 'parcel_detail_provider.dart';
import 'parcel_number.dart';
import 'task_actions.dart';
import 'task_row.dart' show statusKey;
import 'task_summary.dart';
import 'tasks_list_controller.dart';

/// The driver's parcel writes as one set of flows, used by Task details and
/// by the Home current-task card (owner redesign task: "exactly the existing
/// flows"). Start delivery and Confirm delivery ask through the ConfirmDialog
/// (OD-133); a COD delivery asks through its own dialog with one idempotency
/// key per dialog (OD-160); a parcel that needs proof opens the proof screen
/// first (OD-237); Record failed delivery opens its reason sheet; a refused
/// start for custody asks to receive the parcel (OD-233). A failure is
/// explained on the screen ([actionNotice]) and never replayed.
mixin TaskActionsHost<W extends ConsumerStatefulWidget> on ConsumerState<W> {
  /// The last refused or uncertain write, shown on the screen until the next
  /// attempt (never only a toast, OD-129).
  String? actionNotice;

  /// 409 `COD_REQUIRED` with the full body (OD-147): COD delivery is off for
  /// the company, so Confirm delivery stays disabled on this screen.
  bool codNotEnabled = false;

  /// Where Receive parcels opens: inside the tab the screen belongs to.
  String get receivePath {
    final path = GoRouterState.of(context).uri.path;
    return path.startsWith('/home') ? '/home/receive' : '/tasks/receive';
  }

  /// Lists and totals that may change after a write (reads only).
  void refreshAfterWrite(String parcelId) {
    ref
      ..invalidate(tasksListProvider)
      ..invalidate(taskSummaryProvider)
      ..invalidate(daySummaryProvider)
      ..invalidate(parcelDetailProvider(parcelId));
  }

  /// Sends one write with the revision on screen, then refreshes; a failure
  /// is explained on the page and never replayed. Runs inside the
  /// ConfirmDialog or the reason sheet, which stay pending (and the action
  /// buttons disabled) until it completes, so a write is never sent twice.
  /// Never throws, except an unknown outcome when [rethrowUncertain] is set:
  /// the COD dialog then stays open to retry with the same key (OD-160).
  Future<void> runWrite(
    Task task,
    DriverAction action, {
    String? reason,
    String? note,
    CodCollection? collection,
    DeliveryProofInput? proof,
    bool rethrowUncertain = false,
  }) async {
    final repository = ref.read(tasksRepositoryProvider);
    setState(() => actionNotice = null);
    try {
      await switch (action) {
        DriverAction.startDelivery => repository.startDelivery(
          task.parcelId,
          revision: task.revision,
        ),
        DriverAction.delivered => repository.delivered(
          task.parcelId,
          revision: task.revision,
          collection: collection,
          proof: proof,
        ),
        DriverAction.failed => repository.failed(
          task.parcelId,
          revision: task.revision,
          reason: reason!,
          note: note,
        ),
      };
    } on Object catch (error) {
      if (rethrowUncertain && isUncertainOutcome(error)) rethrow;
      unawaited(HapticFeedback.heavyImpact());
      if (mounted) await explainFailure(actionFailureOf(error), task);
      return;
    }
    unawaited(HapticFeedback.lightImpact());
    if (!mounted) return;
    refreshAfterWrite(task.parcelId);
    showToast(
      context,
      message: withParcelNumber(
        context.tr(switch (action) {
          DriverAction.startDelivery => 'action_startDone',
          DriverAction.delivered => 'action_deliverDone',
          DriverAction.failed => 'action_failedDone',
        }),
        task.trackingNumber,
        context.tr,
      ),
      dismissLabel: context.tr('close'),
      tone: StatusTone.success,
    );
  }

  /// Takes the failure's next step and says what changed on the server.
  Future<void> explainFailure(ActionFailure failure, Task before) async {
    final tr = context.tr;
    var text = actionFailureText(failure, tr);
    if (failure.refreshIdentity) {
      unawaited(ref.read(sessionProvider.notifier).refreshIdentity());
    }
    if (failure.refreshList) ref.invalidate(tasksListProvider);
    if (failure.codNotEnabled) setState(() => codNotEnabled = true);
    if (failure.custodyRequired) {
      // OD-233: a calm dialog, not an error, once the Start dialog has
      // closed; the tile and the notice learn that the parcel waits.
      ref.invalidate(pendingCustodyProvider);
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) unawaited(askToReceive(before));
      });
      return;
    }
    if (failure.reload) {
      try {
        final fresh = await ref.refresh(
          parcelDetailProvider(before.parcelId).future,
        );
        final status = fresh.task.status;
        if (failure.messageKey == 'action_amountChanged') {
          // OD-160: the server's new amount, formatted, never computed here.
          final amount = ltrIsolate(
            formatMoney(fresh.task.amountToCollect, fresh.task.currency),
          );
          text = '$text ${tr('action_nowAmount').replaceAll('AMOUNT', amount)}';
        } else if (status != before.status) {
          text =
              '$text ${tr('action_nowStatus').replaceAll('STATUS', tr(statusKey(status)))}';
        } else if (failure.messageKey == 'action_unknownOutcome') {
          text = tr('action_notSaved');
        }
      } on Object {
        // The reload shows its own error state; keep the write's message.
      }
    }
    // Every message names the parcel by the number the web shows.
    text = withParcelNumber(text, before.trackingNumber, tr);
    if (mounted) setState(() => actionNotice = text);
  }

  /// OD-233: "يجب تأكيد استلام الطرد أولاً" with Receive parcel, which
  /// opens Receive parcels with this parcel's number in the field.
  Future<void> askToReceive(Task task) async {
    final tr = context.tr;
    final open = await showConfirmDialog(
      context,
      title: tr('custody_required'),
      consequence: withParcelNumber(
        tr('custody_requiredBody'),
        task.trackingNumber,
        tr,
      ),
      confirmLabel: tr('custody_receive'),
      cancelLabel: tr('cancel'),
      onConfirm: () async {},
      errorText: (_) => tr('error_server'),
    );
    if (open && mounted) openReceive(task);
  }

  void openReceive(Task task) {
    final number = task.trackingNumber;
    unawaited(
      context.push(
        number == null
            ? receivePath
            : '$receivePath?number=${Uri.encodeQueryComponent(number)}',
      ),
    );
  }

  /// OD-160: Confirm delivery of a parcel with an amount to collect. The
  /// dialog names the server's amount and currency (OD-123) and needs an
  /// explicit confirm. Its idempotency key is made when it opens and reused
  /// for every retry inside it until a final answer (success or a refusal);
  /// a new dialog is a new attempt with a new key. Nothing is kept or
  /// replayed after the dialog closes (BR-123).
  Future<void> confirmCod(Task task, {DeliveryProofInput? proof}) async {
    final tr = context.tr;
    final collection = CodCollection(
      amount: task.amountToCollect,
      currency: task.currency,
      idempotencyKey: ref.read(idempotencyKeyProvider)(),
    );
    Object? uncertain;
    Future<void> send() async {
      try {
        await runWrite(
          task,
          DriverAction.delivered,
          collection: collection,
          proof: proof,
          rethrowUncertain: true,
        );
        uncertain = null;
      } on Object catch (error) {
        uncertain = error;
        rethrow;
      }
    }

    final label = tr('action_deliver');
    final amount = ltrIsolate(formatMoney(task.amountToCollect, task.currency));
    // DRIVER_BACKLOG 21 (OD-228): TalkBack reads the amount with the
    // currency's name ("5.250 Jordanian dinars"), not its sign or code.
    final spokenAmount = moneySemantics(
      context,
      task.amountToCollect,
      task.currency,
    );
    String consequence(String amountText) => withParcelNumber(
      tr('action_deliverCodConsequence').replaceAll('AMOUNT', amountText),
      task.trackingNumber,
      tr,
    );
    final confirmed = await showConfirmDialog(
      context,
      title: label,
      consequence: consequence(amount),
      consequenceSemanticsLabel: consequence(spokenAmount),
      confirmLabel: label,
      cancelLabel: tr('cancel'),
      // The core dialog runs it once, even for two taps in one frame (0.6.0).
      onConfirm: send,
      errorText: (_) => tr('action_codRetry'),
    );
    // Closed after an unknown outcome: compare with the server first.
    final unknown = uncertain;
    if (!confirmed && unknown != null && mounted) {
      await explainFailure(actionFailureOf(unknown), task);
    }
  }

  /// OD-237: a parcel that needs proof opens the proof screen first; COD
  /// then follows with its own dialog (OD-160), otherwise the proof screen's
  /// confirmation sends the delivery. Cancelled: nothing is sent.
  Future<void> deliverWithProof(Task task) async {
    final proof = await Navigator.of(context).push<DeliveryProofInput>(
      MaterialPageRoute(
        builder: (_) =>
            ProofPage(task: task, collects: task.hasAmountToCollect),
      ),
    );
    if (proof == null || !mounted) return;
    if (task.hasAmountToCollect) {
      await confirmCod(task, proof: proof);
    } else {
      await runWrite(task, DriverAction.delivered, proof: proof);
    }
  }

  /// OD-133: Start and Confirm ask through ConfirmDialog, which runs the
  /// write; Record failed delivery opens its reason sheet, which is its
  /// confirmation and runs the write. A COD delivery has its own dialog.
  ActionSpec actionSpec(Task task, DriverAction action, {String? reason}) {
    final label = context.tr(switch (action) {
      DriverAction.startDelivery => 'action_start',
      DriverAction.delivered => 'action_deliver',
      DriverAction.failed => 'action_failed',
    });
    final icon = switch (action) {
      DriverAction.startDelivery => Icons.local_shipping_outlined,
      DriverAction.delivered => Icons.check_circle_outlined,
      DriverAction.failed => Icons.report_outlined,
    };
    if (action == DriverAction.failed) {
      return ActionSpec(
        label: label,
        icon: icon,
        disabledReason: reason,
        // The secondary is a text action under the full-width primary.
        variant: FleetoraButtonVariant.ghost,
        // The modal sheet covers the actions while it is open.
        onPressed: () async => unawaited(
          showFailedDeliverySheet(
            context,
            trackingNumber: task.trackingNumber,
            onSubmit: (choice, note) =>
                runWrite(task, action, reason: choice, note: note),
          ),
        ),
      );
    }
    // OD-237: proof first. The COD-off reason (OD-177) still disables it.
    if (action == DriverAction.delivered && task.proofRequirement.needsName) {
      final codOff =
          task.hasAmountToCollect && ref.read(codDeliveryFlagProvider) == false;
      return ActionSpec(
        label: label,
        icon: icon,
        disabledReason: codOff
            ? context.tr('cod_disabledNotice')
            : codNotEnabled && task.hasAmountToCollect
            ? context.tr('error_codNotEnabled')
            : reason,
        onPressed: () async => unawaited(deliverWithProof(task)),
      );
    }
    if (action == DriverAction.delivered && task.hasAmountToCollect) {
      // OD-177: the server's flag says COD delivery is off, so the action is
      // disabled with the reason before the driver taps; unknown (config not
      // read) and on keep today's behavior.
      final codOff = ref.read(codDeliveryFlagProvider) == false;
      return ActionSpec(
        label: label,
        icon: icon,
        disabledReason: codOff
            ? context.tr('cod_disabledNotice')
            : codNotEnabled
            ? context.tr('error_codNotEnabled')
            : reason,
        // Like the reason sheet: the modal dialog covers the bar while open.
        onPressed: () async => unawaited(confirmCod(task)),
      );
    }
    final start = action == DriverAction.startDelivery;
    return ActionSpec(
      label: label,
      icon: icon,
      disabledReason: reason,
      onPressed: () => runWrite(task, action),
      confirmation: ConfirmationSpec(
        title: label,
        consequence: withParcelNumber(
          context.tr(
            start ? 'action_startConsequence' : 'action_deliverConsequence',
          ),
          task.trackingNumber,
          context.tr,
        ),
        confirmLabel: label,
        cancelLabel: context.tr('cancel'),
        // runWrite explains its own failures on the page and never throws.
        errorText: (_) => context.tr('error_server'),
      ),
    );
  }

  /// The primary action's reason when the company requires the receipt first
  /// and this parcel waits for it (OD-233); null otherwise.
  bool custodyBlocks(Task task, TaskActionPlan? plan) =>
      plan?.primary == DriverAction.startDelivery &&
      ref.watch(custodyBlocksStartProvider(task.parcelId));
}
