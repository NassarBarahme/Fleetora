import 'dart:async';

import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/localization/copy.dart';
import '../../core/clock.dart';
import '../../core/phone_launcher.dart';
import '../../core/session/driver_session.dart';
import '../../core/whatsapp.dart';
import '../../core/widgets/a11y.dart';
import '../../core/widgets/feedback.dart';
import '../../core/widgets/layout.dart';
import '../../core/widgets/offline_strip.dart';
import '../../core/widgets/surfaces.dart';
import '../app_config/app_config.dart';
import 'data/task.dart';
import 'parcel_detail_provider.dart';
import 'task_actions.dart';
import 'task_actions_host.dart';
import 'task_launch.dart';
import 'task_row.dart' show statusKey;

export 'parcel_detail_provider.dart';
export 'task_row.dart' show statusKey;

/// Task details with the driver actions (DESIGN_SYSTEM_MOBILE.md, owner
/// redesign task; DRIVER_API_V1 §3.3, §4; OD-118, OD-132, OD-133): a light
/// header; a header block with the status (dot and text), the priority only
/// for URGENT or HIGH, the full tracking number (selectable, with Copy) and
/// the recipient's name; then grouped sections (Recipient, Address, COD,
/// Notes, the recorded proof, Parcel, Attempts) and the docked ActionBar.
/// The writes are the shared flows of [TaskActionsHost].
class TaskDetailsPage extends ConsumerStatefulWidget {
  const TaskDetailsPage({super.key, required this.id});
  final String id;

  @override
  ConsumerState<TaskDetailsPage> createState() => _TaskDetailsPageState();
}

class _TaskDetailsPageState extends ConsumerState<TaskDetailsPage>
    with TaskActionsHost {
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
    final notice = actionNotice;
    // OD-233: the company requires the receipt first and this parcel waits
    // for it; flag off or unknown changes nothing.
    final custodyBlocked = value != null && custodyBlocks(value.task, plan);
    return Scaffold(
      appBar: LightAppBar(title: context.tr('details_title')),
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
      body: Column(
        children: [
          const OfflineStrip(),
          Expanded(
            child: switch (detail) {
              AsyncData(:final value) => RefreshIndicator(
                onRefresh: () => ref.refresh(provider.future),
                child: _Details(
                  detail: value,
                  loadedAt: _loadedAt,
                  // OD-233: under the header, like the COD-off notice.
                  custodyNotice: custodyBlocked
                      ? _CustodyNotice(onReceive: () => openReceive(value.task))
                      : null,
                ),
              ),
              AsyncError(:final error) => SingleChildScrollView(
                child: ErrorView(
                  error: error,
                  onRetry: () => ref.invalidate(provider),
                ),
              ),
              _ => Center(
                child: LoadingState(label: context.tr('details_loading')),
              ),
            },
          ),
        ],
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
      primary: actionSpec(
        detail.task,
        plan.primary,
        reason: custodyBlocked ? context.tr('custody_required') : null,
      ),
      secondary: secondary == null ? null : actionSpec(detail.task, secondary),
    );
  }
}

/// The full tracking number, selectable, LTR, one line that scrolls sideways
/// and never wraps, with a Copy button (OD-153). Copies the value exactly as
/// stored; read digit by digit.
class TrackingNumberLine extends StatelessWidget {
  const TrackingNumberLine({super.key, required this.tracking});
  final String tracking;

  Future<void> _copy(BuildContext context) async {
    await Clipboard.setData(ClipboardData(text: tracking));
    if (!context.mounted) return;
    unawaited(HapticFeedback.lightImpact());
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
    return Row(
      children: [
        Expanded(
          child: Semantics(
            label: trackingNumberSemantics(context, tracking),
            excludeSemantics: true,
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 48),
              child: Align(
                alignment: AlignmentDirectional.centerStart,
                child: SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  reverse: rtl,
                  child: SelectableText(
                    trackingNumberText(tracking),
                    key: const Key('details.tracking'),
                    textDirection: TextDirection.ltr,
                    maxLines: 1,
                    style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                      color: FleetoraColors.mutedForeground,
                      fontFeatures: tabular,
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
        IconButton(
          key: const Key('details.copyTracking'),
          tooltip: context.tr('details_copyTracking'),
          color: FleetoraColors.navy,
          icon: const Icon(Icons.copy_outlined, size: 20),
          onPressed: () => unawaited(_copy(context)),
        ),
      ],
    );
  }
}

/// A section: its title, then ONE grouped surface with its rows.
class DetailSection extends StatelessWidget {
  const DetailSection({super.key, required this.title, required this.children});
  final String title;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    if (children.isEmpty) return const SizedBox.shrink();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SectionHeader(title: title),
        GroupedSurface(children: children),
      ],
    );
  }
}

/// A row of a grouped surface: 16 inset, at least 48dp.
class SurfaceRow extends StatelessWidget {
  const SurfaceRow({super.key, required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) => ConstrainedBox(
    constraints: const BoxConstraints(minHeight: 48),
    child: Padding(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
      child: child,
    ),
  );
}

/// The header block, then one grouped section per subject.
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
    final tracking = task.trackingNumber;
    final landmark = task.destinationLandmark?.trim() ?? '';
    final notes = [
      (context.tr('details_instructions'), detail.instructions),
      (context.tr('details_customerNotes'), detail.customerNotes),
    ].where((note) => note.$2?.trim().isNotEmpty ?? false).toList();
    final phones = [
      if (task.recipientPhone case final phone?)
        _PhoneRow(
          label: context.tr('details_phone'),
          e164: phone,
          tooltipKey: 'primary',
          callable: active,
        ),
      if (task.secondaryPhone case final phone?)
        _PhoneRow(
          label: context.tr('details_secondaryPhone'),
          e164: phone,
          tooltipKey: 'secondary',
          callable: active,
        ),
    ];
    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.fromLTRB(Gaps.screen, 16, Gaps.screen, 24),
      children: [
        Wrap(
          spacing: 12,
          runSpacing: 8,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            StatusLine(
              key: const Key('details.status'),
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
        if (tracking != null) TrackingNumberLine(tracking: tracking),
        Semantics(
          header: true,
          child: Text(
            task.recipientName ?? '—',
            key: const Key('details.recipientName'),
            style: text.headlineSmall?.copyWith(color: FleetoraColors.navy),
          ),
        ),
        if (loadedAt != null) ...[
          const SizedBox(height: 4),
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
        if (detail.deliveryProof case final proof?)
          _RecordedProof(proof: proof),
        DetailSection(title: context.tr('details_recipient'), children: phones),
        DetailSection(
          title: context.tr('details_address'),
          children: [
            SurfaceRow(child: Text(task.destination, style: text.bodyLarge)),
            ...infoRows([
              (context.tr('details_locality'), task.destinationLocality, false),
              (context.tr('details_area'), task.destinationArea, false),
            ]),
            if (landmark.isNotEmpty)
              SurfaceRow(
                // The landmark is what drivers look for.
                child: MergeSemantics(
                  key: const Key('details.landmark'),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Icon(
                        Icons.flag_outlined,
                        size: 20,
                        color: FleetoraColors.navy,
                      ),
                      const SizedBox(width: 12),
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
            SurfaceRow(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (pin != null)
                    ClipRRect(
                      borderRadius: BorderRadius.circular(
                        FleetoraRadius.control,
                      ),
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
                      onPressed: () =>
                          unawaited(openInMaps(context, ref, task)),
                    ),
                    const SizedBox(height: 4),
                    FleetoraButton(
                      key: const Key('details.waze'),
                      label: context.tr('details_waze'),
                      variant: FleetoraButtonVariant.ghost,
                      expand: true,
                      onPressed: () =>
                          unawaited(openInWaze(context, ref, task)),
                    ),
                  ],
                ],
              ),
            ),
          ],
        ),
        DetailSection(
          title: context.tr('tasks_cod'),
          children: [
            SurfaceRow(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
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
                          fontFeatures: tabular,
                        ),
                      ),
                    ),
                    const SizedBox(height: 8),
                    DetailField(
                      label: context.tr('details_codMethod'),
                      value: context.tr('details_cash'),
                      last: true,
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
            ),
          ],
        ),
        if (notes.isNotEmpty)
          DetailSection(
            title: context.tr('details_notes'),
            children: [
              for (final (label, value) in notes)
                SurfaceRow(
                  child: DetailField(label: label, value: value, last: true),
                ),
            ],
          ),
        DetailSection(
          title: context.tr('details_parcel'),
          children: infoRows([
            (context.tr('details_merchant'), detail.merchantName, false),
            (context.tr('details_pieces'), '${detail.pieces}', true),
            (context.tr('details_weight'), detail.weight?.toString(), true),
            (context.tr('details_description'), detail.description, false),
          ]),
        ),
        DetailSection(
          title: context.tr('details_attempts'),
          children: [
            if (detail.attempts.isEmpty)
              SurfaceRow(
                child: Text(
                  context.tr('details_noAttempts'),
                  style: text.bodyMedium,
                ),
              )
            else
              for (final attempt in detail.attempts) _Attempt(attempt: attempt),
          ],
        ),
      ],
    );
  }
}

/// Short facts as rows of a grouped surface: the label at the start, the
/// value at the end (wrapping under it with large text); one TalkBack stop
/// each. Facts without a value are left out.
List<Widget> infoRows(List<(String label, String? value, bool ltr)> facts) => [
  for (final (label, value, ltr) in facts)
    if (value != null && value.trim().isNotEmpty)
      SurfaceRow(
        child: MergeSemantics(
          child: Builder(
            builder: (context) {
              final text = Theme.of(context).textTheme;
              return Wrap(
                alignment: WrapAlignment.spaceBetween,
                spacing: 16,
                runSpacing: 4,
                children: [
                  Text(
                    label,
                    style: text.bodyMedium?.copyWith(
                      color: FleetoraColors.mutedForeground,
                    ),
                  ),
                  Text(
                    value,
                    textDirection: ltr ? TextDirection.ltr : null,
                    style: text.bodyMedium?.copyWith(
                      color: FleetoraColors.navy,
                      fontFeatures: tabular,
                    ),
                  ),
                ],
              );
            },
          ),
        ),
      ),
];

/// A labelled value; hidden when the server sent nothing. One TalkBack stop:
/// the label, then its value.
class DetailField extends StatelessWidget {
  const DetailField({
    super.key,
    required this.label,
    required this.value,
    this.ltr = false,
    this.last = false,
  });
  final String label;
  final String? value;
  final bool ltr;

  /// No space under it (the last field of a row).
  final bool last;

  @override
  Widget build(BuildContext context) {
    final value = this.value;
    if (value == null || value.isEmpty) return const SizedBox.shrink();
    return Padding(
      padding: EdgeInsets.only(bottom: last ? 0 : 8),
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

/// OD-40 phone: national grouped display, always LTR; the call link keeps
/// E.164. Call and WhatsApp while the parcel is still the driver's; WhatsApp
/// only for a recognized mobile ([whatsAppUri]).
class _PhoneRow extends ConsumerWidget {
  const _PhoneRow({
    required this.label,
    required this.e164,
    required this.tooltipKey,
    required this.callable,
  });
  final String label;
  final String e164;
  final String tooltipKey;

  /// False for a parcel that is no longer the driver's to deliver.
  final bool callable;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final display = formatPhoneDisplay(e164);
    final whatsApp = callable && whatsAppUri(e164) != null;
    return Padding(
      padding: const EdgeInsetsDirectional.fromSTEB(16, 4, 4, 4),
      child: Row(
        children: [
          Expanded(
            child: MergeSemantics(
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 8),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      label,
                      style: Theme.of(context).textTheme.bodySmall
                          ?.copyWith(color: FleetoraColors.mutedForeground),
                    ),
                    PhoneText(
                      e164,
                      style: Theme.of(context).textTheme.bodyLarge
                          ?.copyWith(fontFeatures: tabular),
                    ),
                  ],
                ),
              ),
            ),
          ),
          if (whatsApp)
            IconButton(
              key: Key('details.whatsapp.$tooltipKey'),
              color: FleetoraColors.navy,
              tooltip: context
                  .tr('details_whatsApp')
                  .replaceAll('PHONE', display),
              icon: const Icon(Icons.chat_outlined),
              onPressed: () => unawaited(openWhatsApp(context, ref, e164)),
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

/// One attempt as a row: the outcome (dot and text) and its time, then the
/// reason and the note.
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
    return SurfaceRow(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Wrap(
            spacing: 12,
            runSpacing: 4,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              StatusLine(
                status: outcome,
                semanticsKey: 'a11y_outcome',
                label: context.tr(
                  outcome == 'FAILED' || outcome == 'DELIVERED'
                      ? 'attempt_$outcome'
                      : 'attempt_other',
                ),
              ),
              Text(
                formatIsoDateTime(attempt.createdAt, context.localeName),
                style: muted?.copyWith(fontFeatures: tabular),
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

/// "التوثيق": "تم توثيق التسليم", the recipient and the time; the photo is
/// never shown (OD-237).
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
    return DetailSection(
      key: const Key('details.recordedProof'),
      title: context.tr('details_proofSection'),
      children: [
        SurfaceRow(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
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
              if (proof.photo)
                Text(context.tr('proof_photoAttached'), style: muted),
            ],
          ),
        ),
      ],
    );
  }
}
