import 'dart:async';

import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/localization/copy.dart';
import '../../core/phone_launcher.dart';
import '../../core/session/driver_session.dart';
import '../../core/widgets/feedback.dart';
import 'data/task.dart';
import 'data/tasks_repository.dart';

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

Duration? _retryParcelRead(int retryCount, Object error) {
  if (error is ApiFailure &&
      error.kind != FailureKind.network &&
      error.kind != FailureKind.server) {
    return null;
  }
  return ProviderContainer.defaultRetry(retryCount, error);
}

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
    }, retry: _retryParcelRead);

/// Read-only Task details (DESIGN_SYSTEM_MOBILE.md §8.2). Actions arrive with
/// the Driver API PR-3 screens; this page has none.
class TaskDetailsPage extends ConsumerWidget {
  const TaskDetailsPage({super.key, required this.id});
  final String id;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final provider = parcelDetailProvider(id);
    final detail = ref.watch(provider);
    return Scaffold(
      appBar: AppBar(title: Text(context.tr('details_title'))),
      body: switch (detail) {
        AsyncData(:final value) => RefreshIndicator(
          onRefresh: () => ref.refresh(provider.future),
          child: _Details(detail: value),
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
}

class _Details extends ConsumerWidget {
  const _Details({required this.detail});
  final ParcelDetail detail;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final task = detail.task;
    final tracking = task.trackingNumber;
    final pin = task.pin;
    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.all(16),
      children: [
        if (tracking != null)
          Semantics(
            label:
                '${context.tr('tasks_tracking')} ${trackingNumberText(tracking)}',
            excludeSemantics: true,
            child: Align(
              alignment: AlignmentDirectional.centerStart,
              child: Text(
                trackingNumberText(tracking),
                textDirection: TextDirection.ltr,
                style: Theme.of(context).textTheme.titleLarge,
              ),
            ),
          ),
        const SizedBox(height: 8),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            StatusBadge(
              status: task.status,
              label: context.tr('status_${task.status}'),
            ),
            if (task.priority == 'URGENT' || task.priority == 'HIGH')
              StatusBadge(
                status: task.priority,
                label: context.tr('priority_${task.priority}'),
              ),
          ],
        ),
        _Section(
          title: context.tr('details_recipient'),
          children: [
            _Field(
              label: context.tr('details_recipientName'),
              value: task.recipientName,
            ),
            _PhoneField(
              label: context.tr('details_phone'),
              e164: task.recipientPhone,
              tooltipKey: 'primary',
            ),
            if (task.secondaryPhone != null)
              _PhoneField(
                label: context.tr('details_secondaryPhone'),
                e164: task.secondaryPhone,
                tooltipKey: 'secondary',
              ),
          ],
        ),
        _Section(
          title: context.tr('details_address'),
          children: [
            Text(task.destination),
            _Field(
              label: context.tr('details_locality'),
              value: task.destinationLocality,
            ),
            _Field(
              label: context.tr('details_area'),
              value: task.destinationArea,
            ),
            _Field(
              label: context.tr('details_landmark'),
              value: task.destinationLandmark,
            ),
            const SizedBox(height: 8),
            if (pin != null)
              ref.watch(pinMapBuilderProvider)(pin, context.tr('details_map'))
            else
              Text(
                context.tr('details_noPin'),
                style: Theme.of(context).textTheme.bodyMedium
                    ?.copyWith(color: FleetoraColors.mutedForeground),
              ),
          ],
        ),
        _Section(
          title: context.tr('tasks_cod'),
          children: [
            if (task.hasAmountToCollect)
              Align(
                alignment: AlignmentDirectional.centerStart,
                child: MoneyText(
                  task.amountToCollect,
                  task.currency,
                  style: Theme.of(context).textTheme.titleMedium,
                ),
              )
            else
              Text(context.tr('details_nothingToCollect')),
          ],
        ),
        _Section(
          title: context.tr('details_parcel'),
          children: [
            _Field(
              label: context.tr('details_merchant'),
              value: detail.merchantName,
            ),
            _Field(
              label: context.tr('details_pieces'),
              value: '${detail.pieces}',
              ltr: true,
            ),
            _Field(
              label: context.tr('details_weight'),
              value: detail.weight?.toString(),
              ltr: true,
            ),
            _Field(
              label: context.tr('details_description'),
              value: detail.description,
            ),
            _Field(
              label: context.tr('details_instructions'),
              value: detail.instructions,
            ),
            _Field(
              label: context.tr('details_customerNotes'),
              value: detail.customerNotes,
            ),
          ],
        ),
        _Section(
          title: context.tr('details_attempts'),
          children: [
            if (detail.attempts.isEmpty)
              Text(context.tr('details_noAttempts'))
            else
              for (final attempt in detail.attempts) _Attempt(attempt: attempt),
          ],
        ),
      ],
    );
  }
}

class _Section extends StatelessWidget {
  const _Section({required this.title, required this.children});
  final String title;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 24),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Semantics(
          header: true,
          child: Text(title, style: Theme.of(context).textTheme.titleSmall),
        ),
        const SizedBox(height: 8),
        ...children,
      ],
    ),
  );
}

/// A labelled value; hidden when the server sent nothing.
class _Field extends StatelessWidget {
  const _Field({required this.label, required this.value, this.ltr = false});
  final String label;
  final String? value;
  final bool ltr;

  @override
  Widget build(BuildContext context) {
    final value = this.value;
    if (value == null || value.isEmpty) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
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
    );
  }
}

/// OD-40 phone: national grouped display, always LTR; the call link keeps E.164.
class _PhoneField extends ConsumerWidget {
  const _PhoneField({
    required this.label,
    required this.e164,
    required this.tooltipKey,
  });
  final String label;
  final String? e164;
  final String tooltipKey;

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
          IconButton(
            key: Key('details.call.$tooltipKey'),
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
                StatusBadge(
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
