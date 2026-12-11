import 'dart:async';

import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../app/localization/copy.dart';
import '../../core/clock.dart';
import '../../core/networking/resilience.dart';
import '../../core/phone_launcher.dart';
import '../../core/session/driver_session.dart';
import '../../core/widgets/a11y.dart';
import '../../core/widgets/feedback.dart';
import '../../core/widgets/layout.dart';
import '../app_config/app_config.dart';
import '../custody/pending_custody.dart';
import 'parcel_number.dart';
import 'data/idempotency_key.dart';
import 'data/task.dart';
import 'data/tasks_repository.dart';
import '../proof/proof_page.dart';
import 'task_actions.dart';
import 'task_launch.dart';
import 'tasks_list_controller.dart';

/// Builds the read-only map for a pin. The default is the core MapLibre
/// [PinPreview]; tests replace it because the map view needs a device.
final pinMapBuilderProvider =
    Provider<Widget Function(GeoPin pin, String semanticLabel)>(
      (ref) =>
          (pin, label) => PinPreview(
            pin: pin,
            mapStyleUrl: AppConfig.mapStyleUrl,
            semanticLabel: label,
          ),
    );

/// `GET /driver/parcels/:id` for the signed-in driver.
final parcelDetailProvider = FutureProvider.autoDispose
    .family<ParcelDetail, String>((ref, id) async {
      final driverId = ref.watch(
        sessionProvider.select((session) => session.asData?.value?.id),
      );
      if (driverId == null) throw const ApiFailure(FailureKind.unauthorized);
      try {
        return await ref.watch(tasksRepositoryProvider).parcel(id);
      } on ApiFailure catch (failure) {
        if (failure.code == 'DRIVER_OFFBOARDED') {
          unawaited(ref.read(sessionProvider.notifier).refreshIdentity());
        }
        rethrow;
      }
      // OD-161: the client retries a GET at most twice; nothing more here.
    }, retry: noProviderRetry);

/// Task details with the driver actions (DESIGN_SYSTEM_MOBILE.md §8.2,
/// DRIVER_API_V1 §3.3, §4; OD-118, OD-132, OD-133).
class TaskDetailsPage extends ConsumerStatefulWidget {
  const TaskDetailsPage({super.key, required this.id});
  final String id;

  @override
  ConsumerState<TaskDetailsPage> createState() => _TaskDetailsPageState();
}

class _TaskDetailsPageState extends ConsumerState<TaskDetailsPage> {
  /// The last refused or uncertain write, shown above the actions until the
  /// next attempt (never only a toast, OD-129).
  String? _notice;

  /// 409 `COD_REQUIRED` with the full body (OD-147): COD delivery is off for
  /// the company, so Confirm delivery stays disabled on this screen.
  bool _codNotEnabled = false;

  /// When the parcel on screen was last read from the server.
  DateTime? _loadedAt;

  @override
  void initState() {
    super.initState();
    ref.listenManual(parcelDetailProvider(widget.id), (_, next) {
      if (next.hasValue && !next.isLoading && mounted) {
        setState(() => _loadedAt = ref.read(clockProvider)());
      }
    }, fireImmediately: true);
  }

  void _refreshList() => ref.invalidate(tasksListProvider);

  /// Sends one write with the revision on screen, then refreshes; a failure
  /// is explained on the page and never replayed. Runs inside the
  /// ConfirmDialog or the reason sheet, which stay pending (and the ActionBar
  /// disabled) until it completes, so a write is never sent twice. Never
  /// throws, except an unknown outcome when [rethrowUncertain] is set: the COD
  /// dialog then stays open to retry with the same key (OD-160).
  Future<void> _write(
    ParcelDetail detail,
    DriverAction action, {
    String? reason,
    String? note,
    CodCollection? collection,
    DeliveryProofInput? proof,
    bool rethrowUncertain = false,
  }) async {
    final task = detail.task;
    final repository = ref.read(tasksRepositoryProvider);
    setState(() => _notice = null);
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
      if (mounted) await _explain(actionFailureOf(error), task);
      return;
    }
    if (!mounted) return;
    _refreshList();
    ref.invalidate(parcelDetailProvider(widget.id));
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
  Future<void> _explain(ActionFailure failure, Task before) async {
    final tr = context.tr;
    var text = actionFailureText(failure, tr);
    if (failure.refreshIdentity) {
      unawaited(ref.read(sessionProvider.notifier).refreshIdentity());
    }
    if (failure.refreshList) _refreshList();
    if (failure.codNotEnabled) setState(() => _codNotEnabled = true);
    if (failure.custodyRequired) {
      // OD-233: a calm dialog, not an error, once the Start dialog has
      // closed; the strip and the notice learn that the parcel waits.
      ref.invalidate(pendingCustodyProvider);
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) unawaited(_askToReceive(before));
      });
      return;
    }
    if (failure.reload) {
      try {
        final fresh = await ref.refresh(parcelDetailProvider(widget.id).future);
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
    if (mounted) setState(() => _notice = text);
  }

  /// OD-233: "يجب تأكيد استلام الطرد أولاً" with Receive parcel, which
  /// opens Receive parcels with this parcel's number in the field.
  Future<void> _askToReceive(Task task) async {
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
    if (open && mounted) _openReceive(task);
  }

  void _openReceive(Task task) {
    final number = task.trackingNumber;
    unawaited(
      context.push(
        number == null
            ? '/tasks/receive'
            : '/tasks/receive?number=${Uri.encodeQueryComponent(number)}',
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final provider = parcelDetailProvider(widget.id);
    final detail = ref.watch(provider);
    final suspended = ref.watch(
      sessionProvider.select((s) => s.asData?.value?.suspended ?? false),
    );
    final value = detail.asData?.value;
    // Rebuilds the action bar when the COD flag becomes known (OD-177).
    ref.watch(codDeliveryFlagProvider);
    final plan = value == null
        ? null
        : actionPlanFor(value.task, suspended: suspended);
    final notice = _notice;
    final tracking = value?.task.trackingNumber;
    // OD-233: the company requires the receipt first and this parcel waits
    // for it; flag off or unknown changes nothing.
    final custodyBlocked =
        value != null &&
        plan?.primary == DriverAction.startDelivery &&
        ref.watch(custodyBlocksStartProvider(value.task.parcelId));
    return Scaffold(
      appBar: AppBar(
        title: Text(context.tr('details_title')),
        bottom: tracking == null ? null : TrackingBar(tracking: tracking),
      ),
      bottomNavigationBar: value == null || (plan == null && notice == null)
          ? null
          : Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (notice != null)
                  Padding(
                    padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
                    child: NoticeBox(
                      key: const Key('details.actionNotice'),
                      message: notice,
                      tone: StatusTone.warning,
                      icon: Icons.error_outlined,
                    ),
                  ),
                if (plan != null)
                  _actionBar(value, plan, custodyBlocked: custodyBlocked),
              ],
            ),
      body: switch (detail) {
        AsyncData(:final value) => RefreshIndicator(
          onRefresh: () => ref.refresh(provider.future),
          child: _Details(
            detail: value,
            loadedAt: _loadedAt,
            // OD-233: under the header, like the COD-off notice (§14.4).
            custodyNotice: custodyBlocked
                ? _CustodyNotice(onReceive: () => _openReceive(value.task))
                : null,
          ),
        ),
        AsyncError(:final error) => SingleChildScrollView(
          child: ErrorView(
            error: error,
            onRetry: () => ref.invalidate(provider),
          ),
        ),
        _ => Center(child: LoadingState(label: context.tr('details_loading'))),
      },
    );
  }

  /// OD-160: Confirm delivery of a parcel with an amount to collect. The
  /// dialog names the server's amount and currency (OD-123) and needs an
  /// explicit confirm. Its idempotency key is made when it opens and reused
  /// for every retry inside it until a final answer (success or a refusal);
  /// a new dialog is a new attempt with a new key. Nothing is kept or
  /// replayed after the dialog closes (BR-123).
  Future<void> _confirmCod(
    ParcelDetail detail, {
    DeliveryProofInput? proof,
  }) async {
    final task = detail.task;
    final tr = context.tr;
    final collection = CodCollection(
      amount: task.amountToCollect,
      currency: task.currency,
      idempotencyKey: ref.read(idempotencyKeyProvider)(),
    );
    Object? uncertain;
    Future<void> send() async {
      try {
        await _write(
          detail,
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
      await _explain(actionFailureOf(unknown), task);
    }
  }

  /// OD-237: a parcel that needs proof opens the proof screen first; COD
  /// then follows with its own dialog (OD-160), otherwise the proof screen's
  /// confirmation sends the delivery. Cancelled: nothing is sent.
  Future<void> _deliverWithProof(ParcelDetail detail) async {
    final task = detail.task;
    final proof = await Navigator.of(context).push<DeliveryProofInput>(
      MaterialPageRoute(
        builder: (_) =>
            ProofPage(task: task, collects: task.hasAmountToCollect),
      ),
    );
    if (proof == null || !mounted) return;
    if (task.hasAmountToCollect) {
      await _confirmCod(detail, proof: proof);
    } else {
      await _write(detail, DriverAction.delivered, proof: proof);
    }
  }

  /// OD-133: Start and Confirm ask through ConfirmDialog, which runs the
  /// write; Record failed delivery opens its reason sheet, which is its
  /// confirmation and runs the write. A COD delivery has its own dialog.
  ActionSpec _spec(ParcelDetail detail, DriverAction action, {String? reason}) {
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
        // The modal sheet covers the bar while it is open.
        onPressed: () async => unawaited(
          showFailedDeliverySheet(
            context,
            trackingNumber: detail.task.trackingNumber,
            onSubmit: (choice, note) =>
                _write(detail, action, reason: choice, note: note),
          ),
        ),
      );
    }
    // OD-237: proof first. The COD-off reason (OD-177) still disables it.
    if (action == DriverAction.delivered &&
        detail.task.proofRequirement.needsName) {
      final codOff =
          detail.task.hasAmountToCollect &&
          ref.read(codDeliveryFlagProvider) == false;
      return ActionSpec(
        label: label,
        icon: icon,
        disabledReason: codOff
            ? context.tr('cod_disabledNotice')
            : _codNotEnabled && detail.task.hasAmountToCollect
            ? context.tr('error_codNotEnabled')
            : reason,
        onPressed: () async => unawaited(_deliverWithProof(detail)),
      );
    }
    if (action == DriverAction.delivered && detail.task.hasAmountToCollect) {
      // OD-177: the server's flag says COD delivery is off, so the action is
      // disabled with the reason before the driver taps; unknown (config not
      // read) and on keep today's behavior.
      final codOff = ref.read(codDeliveryFlagProvider) == false;
      return ActionSpec(
        label: label,
        icon: icon,
        disabledReason: codOff
            ? context.tr('cod_disabledNotice')
            : _codNotEnabled
            ? context.tr('error_codNotEnabled')
            : reason,
        // Like the reason sheet: the modal dialog covers the bar while open.
        onPressed: () async => unawaited(_confirmCod(detail)),
      );
    }
    final start = action == DriverAction.startDelivery;
    return ActionSpec(
      label: label,
      icon: icon,
      disabledReason: reason,
      onPressed: () => _write(detail, action),
      confirmation: ConfirmationSpec(
        title: label,
        consequence: withParcelNumber(
          context.tr(
            start ? 'action_startConsequence' : 'action_deliverConsequence',
          ),
          detail.task.trackingNumber,
          context.tr,
        ),
        confirmLabel: label,
        cancelLabel: context.tr('cancel'),
        // _write explains its own failures on the page and never throws.
        errorText: (_) => context.tr('error_server'),
      ),
    );
  }

  Widget _actionBar(
    ParcelDetail detail,
    TaskActionPlan plan, {
    bool custodyBlocked = false,
  }) {
    final secondary = plan.secondary;
    return ActionBar(
      // A new revision is a new bar: no state survives a reload.
      key: ValueKey('actions.${detail.task.revision}'),
      primary: _spec(
        detail,
        plan.primary,
        reason: custodyBlocked ? context.tr('custody_required') : null,
      ),
      secondary: secondary == null ? null : _spec(detail, secondary),
    );
  }
}

/// Copy key for any shipment status the server may return after a change.
String statusKey(String status) =>
    const {
      'ASSIGNED',
      'OUT_FOR_DELIVERY',
      'FAILED_DELIVERY',
      'DELIVERED',
      'CANCELLED',
    }.contains(status)
    ? 'status_$status'
    : 'status_other';

/// The full tracking number under the title, selectable, LTR and with a copy
/// button (OD-153); the card shows a shortened form. Copies the value exactly
/// as stored. Its height follows the text size, so 200% never clips it.
class TrackingBar extends StatelessWidget implements PreferredSizeWidget {
  const TrackingBar({super.key, required this.tracking});
  final String tracking;

  @override
  Size get preferredSize => const Size.fromHeight(48);

  Future<void> _copy(BuildContext context) async {
    await Clipboard.setData(ClipboardData(text: tracking));
    if (!context.mounted) return;
    showToast(
      context,
      message: context.tr('details_trackingCopied'),
      dismissLabel: context.tr('close'),
      tone: StatusTone.success,
    );
  }

  @override
  Widget build(BuildContext context) {
    final rtl = Directionality.of(context) == TextDirection.rtl;
    return Padding(
      padding: const EdgeInsetsDirectional.only(start: 16, end: 4),
      child: Row(
        children: [
          Expanded(
            child: Semantics(
              // Read digit by digit, left to right; the Copy button next to
              // it is the accessible way to copy the number.
              label: trackingNumberSemantics(context, tracking),
              excludeSemantics: true,
              // A 48dp target for TalkBack's long press (select, copy).
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 48),
                child: Align(
                  alignment: AlignmentDirectional.centerStart,
                  child: SelectableText(
                    trackingNumberText(tracking),
                    key: const Key('details.tracking'),
                    textDirection: TextDirection.ltr,
                    // Hug the reading start in both directions.
                    textAlign: rtl ? TextAlign.right : TextAlign.left,
                    maxLines: 1,
                    style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                      color: FleetoraColors.navyMuted,
                      fontFeatures: const [FontFeature.tabularFigures()],
                    ),
                  ),
                ),
              ),
            ),
          ),
          IconButton(
            key: const Key('details.copyTracking'),
            tooltip: context.tr('details_copyTracking'),
            color: FleetoraColors.surface,
            icon: const Icon(Icons.copy_outlined, size: 20),
            onPressed: () => unawaited(_copy(context)),
          ),
        ],
      ),
    );
  }
}

/// Header block, then one card per section (OD-166): Recipient, Address,
/// COD, Notes (only when present), Parcel and Attempts.
class _Details extends ConsumerWidget {
  const _Details({
    required this.detail,
    required this.loadedAt,
    this.custodyNotice,
  });
  final ParcelDetail detail;
  final DateTime? loadedAt;
  final Widget? custodyNotice;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final task = detail.task;
    final pin = task.pin;
    final text = Theme.of(context).textTheme;
    final muted = text.bodySmall?.copyWith(
      color: FleetoraColors.mutedForeground,
    );
    final active = isActiveTask(task);
    final loadedAt = this.loadedAt;
    final landmark = task.destinationLandmark?.trim() ?? '';
    final notes = [
      (context.tr('details_instructions'), detail.instructions),
      (context.tr('details_customerNotes'), detail.customerNotes),
    ].where((note) => note.$2?.trim().isNotEmpty ?? false).toList();
    const gap = SizedBox(height: Gaps.cards);
    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.all(Gaps.screen),
      children: [
        Wrap(
          spacing: 8,
          runSpacing: 8,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            NamedBadge(
              kind: BadgeKind.status,
              status: task.status,
              label: context.tr(statusKey(task.status)),
            ),
            if (task.priority == 'URGENT' || task.priority == 'HIGH')
              NamedBadge(
                kind: BadgeKind.priority,
                status: task.priority,
                label: context.tr('priority_${task.priority}'),
              ),
          ],
        ),
        if (loadedAt != null) ...[
          const SizedBox(height: 8),
          Text(
            context
                .tr('tasks_updated')
                .replaceAll('TIME', formatTime(loadedAt, context.localeName)),
            key: const Key('details.updated'),
            style: muted,
          ),
        ],
        if (custodyNotice case final notice?) ...[
          const SizedBox(height: 16),
          notice,
        ],
        // OD-237: the recorded proof, name and time only; never the photo.
        if (detail.deliveryProof case final proof?) ...[
          const SizedBox(height: 16),
          _RecordedProof(proof: proof),
        ],
        const SizedBox(height: 16),
        SectionCard(
          label: context.tr('details_recipient'),
          children: [
            Text(
              task.recipientName ?? '—',
              key: const Key('details.recipientName'),
              style: text.titleSmall?.copyWith(color: FleetoraColors.navy),
            ),
            const SizedBox(height: 8),
            _PhoneField(
              label: context.tr('details_phone'),
              e164: task.recipientPhone,
              tooltipKey: 'primary',
              callable: active,
            ),
            if (task.secondaryPhone != null)
              _PhoneField(
                label: context.tr('details_secondaryPhone'),
                e164: task.secondaryPhone,
                tooltipKey: 'secondary',
                callable: active,
              ),
          ],
        ),
        gap,
        SectionCard(
          label: context.tr('details_address'),
          children: [
            Text(task.destination, style: text.bodyLarge),
            const SizedBox(height: 8),
            DetailField(
              label: context.tr('details_locality'),
              value: task.destinationLocality,
            ),
            DetailField(
              label: context.tr('details_area'),
              value: task.destinationArea,
            ),
            if (landmark.isNotEmpty) ...[
              // The landmark is what drivers look for: highlighted.
              Container(
                key: const Key('details.landmark'),
                padding: const EdgeInsets.all(12),
                margin: const EdgeInsets.only(bottom: 8),
                decoration: BoxDecoration(
                  color: FleetoraColors.primarySubtle,
                  borderRadius: BorderRadius.circular(FleetoraRadius.control),
                ),
                child: MergeSemantics(
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Icon(
                        Icons.flag_outlined,
                        size: 20,
                        color: FleetoraColors.navy,
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(context.tr('details_landmark'), style: muted),
                            Text(
                              landmark,
                              style: text.bodyMedium?.copyWith(
                                fontWeight: FontWeight.w600,
                                color: FleetoraColors.navy,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ],
            if (pin != null)
              ClipRRect(
                borderRadius: BorderRadius.circular(FleetoraRadius.control),
                child: ref.watch(pinMapBuilderProvider)(
                  pin,
                  context.tr('details_map'),
                ),
              )
            else
              Text(
                context.tr('details_noPin'),
                style: text.bodyMedium?.copyWith(
                  color: FleetoraColors.mutedForeground,
                ),
              ),
            if (canNavigate(task)) ...[
              const SizedBox(height: 12),
              FleetoraButton(
                key: const Key('details.quick.navigate'),
                label: context.tr('details_navigate'),
                icon: Icons.directions_outlined,
                variant: FleetoraButtonVariant.outline,
                expand: true,
                onPressed: () => unawaited(openInMaps(context, ref, task)),
              ),
            ],
          ],
        ),
        gap,
        SectionCard(
          label: context.tr('tasks_cod'),
          children: [
            if (task.hasAmountToCollect &&
                ref.watch(codDeliveryFlagProvider) == false) ...[
              NoticeBox(
                key: const Key('details.codDisabled'),
                message: context.tr('cod_disabledNotice'),
                tone: StatusTone.warning,
                icon: Icons.info_outlined,
              ),
              const SizedBox(height: 12),
            ],
            if (task.hasAmountToCollect) ...[
              Align(
                alignment: AlignmentDirectional.centerStart,
                child: MoneyText(
                  task.amountToCollect,
                  task.currency,
                  style: text.titleLarge?.copyWith(
                    color: FleetoraColors.navy,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ),
              const SizedBox(height: 8),
              DetailField(
                label: context.tr('details_codMethod'),
                value: context.tr('details_cash'),
              ),
            ] else
              Text(
                context.tr('tasks_noCod'),
                key: const Key('details.noCod'),
                style: text.bodyMedium?.copyWith(
                  color: FleetoraColors.mutedForeground,
                ),
              ),
          ],
        ),
        if (notes.isNotEmpty) ...[
          gap,
          SectionCard(
            label: context.tr('details_notes'),
            children: [
              for (final (label, value) in notes)
                DetailField(label: label, value: value),
            ],
          ),
        ],
        gap,
        SectionCard(
          label: context.tr('details_parcel'),
          children: [
            DetailField(
              label: context.tr('details_merchant'),
              value: detail.merchantName,
            ),
            DetailField(
              label: context.tr('details_pieces'),
              value: '${detail.pieces}',
              ltr: true,
            ),
            DetailField(
              label: context.tr('details_weight'),
              value: detail.weight?.toString(),
              ltr: true,
            ),
            DetailField(
              label: context.tr('details_description'),
              value: detail.description,
            ),
          ],
        ),
        gap,
        SectionCard(
          label: context.tr('details_attempts'),
          children: [
            if (detail.attempts.isEmpty)
              Text(context.tr('details_noAttempts'), style: text.bodyMedium)
            else
              for (final attempt in detail.attempts) _Attempt(attempt: attempt),
          ],
        ),
      ],
    );
  }
}

/// A labelled value; hidden when the server sent nothing.
class DetailField extends StatelessWidget {
  const DetailField({
    super.key,
    required this.label,
    required this.value,
    this.ltr = false,
  });
  final String label;
  final String? value;
  final bool ltr;

  @override
  Widget build(BuildContext context) {
    final value = this.value;
    if (value == null || value.isEmpty) return const SizedBox.shrink();
    // One TalkBack stop: the label, then its value.
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: MergeSemantics(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              label,
              style: Theme.of(context).textTheme.bodySmall
                  ?.copyWith(color: FleetoraColors.mutedForeground),
            ),
            Text(value, textDirection: ltr ? TextDirection.ltr : null),
          ],
        ),
      ),
    );
  }
}

/// OD-40 phone: national grouped display, always LTR; the call link keeps E.164.
class _PhoneField extends ConsumerWidget {
  const _PhoneField({
    required this.label,
    required this.e164,
    required this.tooltipKey,
    required this.callable,
  });
  final String label;
  final String? e164;
  final String tooltipKey;

  /// False for a parcel that is no longer the driver's to deliver.
  final bool callable;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final e164 = this.e164;
    if (e164 == null) return const SizedBox.shrink();
    final display = formatPhoneDisplay(e164);
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Row(
        children: [
          Expanded(
            // One TalkBack stop, then the call button.
            child: MergeSemantics(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    label,
                    style: Theme.of(context).textTheme.bodySmall
                        ?.copyWith(color: FleetoraColors.mutedForeground),
                  ),
                  PhoneText(e164),
                ],
              ),
            ),
          ),
          if (callable)
            IconButton(
              key: Key('details.call.$tooltipKey'),
              color: FleetoraColors.navy,
              tooltip: context.tr('details_call').replaceAll('PHONE', display),
              icon: const Icon(Icons.call_outlined),
              onPressed: () async {
                final opened = await ref.read(phoneLauncherProvider)(e164);
                if (!opened && context.mounted) {
                  showToast(
                    context,
                    message: context.tr('details_callFailed'),
                    dismissLabel: context.tr('close'),
                    tone: StatusTone.warning,
                  );
                }
              },
            ),
        ],
      ),
    );
  }
}

const _knownReasons = {
  'CUSTOMER_UNREACHABLE',
  'CUSTOMER_NOT_AVAILABLE',
  'CUSTOMER_REFUSED',
  'CUSTOMER_REQUESTED_RESCHEDULE',
  'WRONG_ADDRESS',
  'ADDRESS_INACCESSIBLE',
  'COD_NOT_AVAILABLE',
  'DAMAGED',
  'OTHER',
  'UNREACHABLE',
  'CUSTOMER_CANCELLED',
  'ATTEMPTS_EXHAUSTED',
  'MERCHANT_REQUESTED',
};

class _Attempt extends StatelessWidget {
  const _Attempt({required this.attempt});
  final ParcelAttempt attempt;

  @override
  Widget build(BuildContext context) {
    final outcome = attempt.outcome;
    final reason = attempt.reason;
    final note = attempt.note;
    final muted = Theme.of(context).textTheme.bodySmall
        ?.copyWith(color: FleetoraColors.mutedForeground);
    return Card(
      margin: const EdgeInsets.only(bottom: 8),
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Wrap(
              spacing: 8,
              runSpacing: 4,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                NamedBadge(
                  kind: BadgeKind.outcome,
                  status: outcome,
                  label: context.tr(
                    outcome == 'FAILED' || outcome == 'DELIVERED'
                        ? 'attempt_$outcome'
                        : 'attempt_other',
                  ),
                ),
                Text(
                  formatIsoDateTime(attempt.createdAt, context.localeName),
                  style: muted,
                ),
              ],
            ),
            if (reason != null) ...[
              const SizedBox(height: 4),
              Text(
                context.tr(
                  _knownReasons.contains(reason)
                      ? 'reason_$reason'
                      : 'reason_unknown',
                ),
              ),
            ],
            if (note != null && note.isNotEmpty) Text(note, style: muted),
          ],
        ),
      ),
    );
  }
}

/// OD-233: the receipt notice above Start delivery when the company requires
/// it: the warning NoticeBox and a full-width outline Receive parcel.
class _CustodyNotice extends StatelessWidget {
  const _CustodyNotice({required this.onReceive});
  final VoidCallback onReceive;

  @override
  Widget build(BuildContext context) => Column(
    key: const Key('details.custodyNotice'),
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      NoticeBox(
        message: context.tr('custody_required'),
        tone: StatusTone.warning,
        icon: Icons.inventory_2_outlined,
      ),
      const SizedBox(height: 8),
      FleetoraButton(
        key: const Key('details.receive'),
        label: context.tr('custody_receive'),
        icon: Icons.inventory_2_outlined,
        variant: FleetoraButtonVariant.outline,
        expand: true,
        onPressed: onReceive,
      ),
    ],
  );
}

/// "تم توثيق التسليم": the recipient and the time; the photo is never shown.
class _RecordedProof extends StatelessWidget {
  const _RecordedProof({required this.proof});
  final RecordedProof proof;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final muted = text.bodySmall?.copyWith(
      color: FleetoraColors.mutedForeground,
    );
    final name = proof.recipientName;
    return SectionCard(
      key: const Key('details.recordedProof'),
      children: [
        Row(
          children: [
            Icon(
              Icons.verified_outlined,
              size: 20,
              color: FleetoraColors.success.foreground,
            ),
            const SizedBox(width: 8),
            Expanded(
              child: Semantics(
                header: true,
                child: Text(
                  context.tr('proof_recorded'),
                  style: text.titleSmall,
                ),
              ),
            ),
          ],
        ),
        const SizedBox(height: 8),
        if (name != null)
          Text(
            '${context.tr('proof_recipient')}: $name',
            style: text.bodyMedium,
          ),
        Text(
          '${context.tr('proof_recordedAt')}: ${formatIsoDateTime(proof.recordedAt, context.localeName)}',
          style: muted,
        ),
        if (proof.photo) Text(context.tr('proof_photoAttached'), style: muted),
      ],
    );
  }
}
