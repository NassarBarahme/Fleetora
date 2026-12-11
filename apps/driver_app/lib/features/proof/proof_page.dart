import 'dart:async';
import 'dart:typed_data';

import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/localization/copy.dart';
import '../../core/clock.dart';
import '../../core/security/redact.dart';
import '../../core/widgets/feedback.dart';
import '../../core/widgets/layout.dart';
import '../tasks/data/idempotency_key.dart';
import '../tasks/data/task.dart';
import '../tasks/data/tasks_repository.dart';
import '../tasks/parcel_number.dart';
import 'camera_page.dart';
import 'proof_repository.dart';
import 'proof_rules.dart';

/// Opens the camera; replaceable in tests and the screenshot tool.
typedef CameraOpener = Future<Uint8List?> Function(BuildContext context);

final cameraOpenerProvider = Provider<CameraOpener>(
  (ref) =>
      // The root navigator: the camera is full screen, above the bottom bar.
      (context) => Navigator.of(context, rootNavigator: true).push<Uint8List>(
        MaterialPageRoute(
          builder: (_) => const ProofCameraPage(),
          fullscreenDialog: true,
        ),
      ),
);

/// Proof of delivery (OD-235, DESIGN_SYSTEM_MOBILE §17.1), shown before the
/// COD dialog: "المستلم" with the required name and, for PHOTO, "صورة التسليم"
/// with the in-app camera, the preview and Retake. The docked primary uploads
/// the photo (a progress state; a failure keeps the photo and offers a manual
/// retry with the same Idempotency-Key) and pops the [DeliveryProofInput].
/// The photo lives in memory only and is cleared on every way out.
class ProofPage extends ConsumerStatefulWidget {
  const ProofPage({super.key, required this.task, required this.collects});
  final Task task;

  /// COD follows (OD-160): the primary reads Continue, not Confirm delivery.
  final bool collects;

  @override
  ConsumerState<ProofPage> createState() => _ProofPageState();
}

class _ProofPageState extends ConsumerState<ProofPage> {
  final _name = TextEditingController();
  bool _showNameError = false;
  Uint8List? _photo;
  String? _proofId;

  /// One key per photo: a manual retry after a failure sends the same one.
  String? _uploadKey;
  bool _uploading = false;
  String? _uploadError;
  String? _photoNotice;
  DateTime? _pausedAt;
  late final AppLifecycleListener _lifecycle;

  ProofRequirement get _requirement => widget.task.proofRequirement;

  @override
  void initState() {
    super.initState();
    _name.addListener(() => setState(() {}));
    _lifecycle = AppLifecycleListener(
      onPause: () => _pausedAt = ref.read(clockProvider)(),
      onResume: () {
        final pausedAt = _pausedAt;
        _pausedAt = null;
        if (_photo != null &&
            _proofId == null &&
            pausedAt != null &&
            ref.read(clockProvider)().difference(pausedAt) >
                proofBackgroundLimit) {
          setState(() {
            _clearPhoto();
            _photoNotice = context.tr('proof_photoExpired');
          });
        }
      },
    );
  }

  @override
  void dispose() {
    _lifecycle.dispose();
    _clearPhoto();
    _name.dispose();
    super.dispose();
  }

  /// Overwrites and drops the only copy, and evicts the decoded preview.
  void _clearPhoto() {
    final photo = _photo;
    if (photo == null) return;
    unawaited(MemoryImage(photo).evict());
    photo.fillRange(0, photo.length, 0);
    _photo = null;
    _proofId = null;
    _uploadKey = null;
    _uploadError = null;
  }

  Future<void> _takePhoto() async {
    final photo = await ref.read(cameraOpenerProvider)(context);
    if (!mounted || photo == null) return;
    setState(() {
      _clearPhoto();
      _photo = photo;
      _photoNotice = null;
    });
  }

  String? _nameError() => switch (checkRecipientName(_name.text)) {
    NameCheck.ok => null,
    NameCheck.empty => context.tr('proof_nameRequired'),
    NameCheck.tooShort => context.tr('proof_nameShort'),
    NameCheck.tooLong => context.tr('proof_nameLong'),
    NameCheck.invalid => context.tr('proof_nameInvalid'),
  };

  bool get _nameOk => checkRecipientName(_name.text) == NameCheck.ok;

  String? get _blocked => !_nameOk
      ? context.tr('proof_needName')
      : _requirement.needsPhoto && _photo == null
      ? context.tr('proof_needPhoto')
      : null;

  /// Uploads when needed, then hands the proof back; never sent twice at once.
  Future<void> _submit() async {
    if (_uploading) return;
    if (!_nameOk) {
      setState(() => _showNameError = true);
      return;
    }
    final name = _name.text.trim();
    if (!_requirement.needsPhoto) {
      Navigator.of(context).pop(DeliveryProofInput(recipientName: name));
      return;
    }
    final photo = _photo;
    if (photo == null) return;
    var proofId = _proofId;
    if (proofId == null) {
      final key = _uploadKey ??= ref.read(idempotencyKeyProvider)();
      setState(() {
        _uploading = true;
        _uploadError = null;
      });
      try {
        proofId = await ref
            .read(proofRepositoryProvider)
            .upload(widget.task.parcelId, photo, idempotencyKey: key);
      } on Object catch (error, stack) {
        if (error is! ApiFailure) {
          reportError(error, stack, source: 'proof-upload');
        }
        if (!mounted) return;
        setState(() {
          _uploading = false;
          _uploadError = error is ApiFailure
              ? _uploadMessage(error)
              : context.tr('proof_uploadFailed');
        });
        return;
      }
      if (!mounted) return;
      _proofId = proofId;
      setState(() => _uploading = false);
    }
    Navigator.of(context)
        .pop(DeliveryProofInput(recipientName: name, proofId: proofId));
  }

  String _uploadMessage(ApiFailure failure) => switch (failure.code) {
    'PROOF_TOO_LARGE' ||
    'PROOF_TYPE' ||
    'PROOF_INVALID_IMAGE' ||
    'PROOF_DIMENSIONS' ||
    'PROOF_EMPTY' => context.tr('proof_uploadRejected'),
    'PROOF_NOT_REQUIRED' ||
    'PROOF_DISABLED' => context.tr('proof_uploadNotNeeded'),
    // Network, server or anything else: one calm sentence, the photo stays.
    _ => context.tr('proof_uploadFailed'),
  };

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final photo = _photo;
    final error = _uploadError;
    final notice = _photoNotice;
    final label = context.tr(
      widget.collects ? 'proof_continue' : 'action_deliver',
    );
    return PopScope(
      canPop: !_uploading,
      child: Scaffold(
        appBar: AppBar(title: Text(context.tr('proof_title'))),
        bottomNavigationBar: ActionBar(
          primary: ActionSpec(
            label: _uploading ? context.tr('proof_uploading') : label,
            icon: widget.collects
                ? Icons.arrow_forward_outlined
                : Icons.check_circle_outlined,
            disabledReason: _uploading
                ? context.tr('proof_uploading')
                : _blocked,
            onPressed: _submit,
          ),
        ),
        body: ListView(
          key: const Key('proof.list'),
          padding: const EdgeInsets.all(Gaps.screen),
          children: [
            if (parcelNumberLine(widget.task.trackingNumber, context.tr)
                case final line?)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Text(
                  line,
                  style: text.bodySmall?.copyWith(
                    color: FleetoraColors.mutedForeground,
                  ),
                ),
              ),
            SectionCard(
              label: context.tr('proof_recipient'),
              children: [
                TextField(
                  key: const Key('proof.name'),
                  controller: _name,
                  enabled: !_uploading,
                  textCapitalization: TextCapitalization.none,
                  autocorrect: false,
                  enableSuggestions: false,
                  keyboardType: TextInputType.name,
                  textInputAction: TextInputAction.done,
                  maxLength: recipientNameMax,
                  decoration: InputDecoration(
                    labelText: context.tr('proof_nameLabel'),
                    counterText: '',
                    errorText:
                        _showNameError || (_name.text.isNotEmpty && !_nameOk)
                        ? _nameError()
                        : null,
                    errorMaxLines: 2,
                  ),
                  onSubmitted: (_) => setState(() => _showNameError = true),
                ),
              ],
            ),
            if (_requirement.needsPhoto) ...[
              const SizedBox(height: Gaps.cards),
              SectionCard(
                label: context.tr('proof_photo'),
                children: [
                  if (notice != null) ...[
                    NoticeBox(
                      message: notice,
                      tone: StatusTone.warning,
                      icon: Icons.report_outlined,
                    ),
                    const SizedBox(height: 8),
                  ],
                  if (photo == null) ...[
                    Text(
                      context.tr('proof_photoHint'),
                      style: text.bodyMedium?.copyWith(
                        color: FleetoraColors.mutedForeground,
                      ),
                    ),
                    const SizedBox(height: 12),
                    FleetoraButton(
                      key: const Key('proof.camera'),
                      label: context.tr('proof_takePhoto'),
                      icon: Icons.photo_camera_outlined,
                      variant: FleetoraButtonVariant.navy,
                      expand: true,
                      onPressed: _uploading ? null : _takePhoto,
                    ),
                  ] else ...[
                    Semantics(
                      image: true,
                      label: context.tr('proof_reviewLabel'),
                      child: ClipRRect(
                        borderRadius: BorderRadius.circular(8),
                        child: AspectRatio(
                          aspectRatio: 4 / 3,
                          child: Image.memory(
                            photo,
                            key: const Key('proof.preview'),
                            fit: BoxFit.cover,
                            gaplessPlayback: true,
                            excludeFromSemantics: true,
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        Icon(
                          _proofId != null
                              ? Icons.cloud_done_outlined
                              : Icons.check_circle_outlined,
                          size: 16,
                          color: FleetoraColors.success.foreground,
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            context.tr(
                              _proofId != null
                                  ? 'proof_uploaded'
                                  : 'proof_photoReady',
                            ),
                            style: text.bodySmall?.copyWith(
                              color: FleetoraColors.success.foreground,
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 8),
                    FleetoraButton(
                      key: const Key('proof.retake'),
                      label: context.tr('proof_retake'),
                      icon: Icons.refresh_outlined,
                      variant: FleetoraButtonVariant.outline,
                      expand: true,
                      onPressed: _uploading || _proofId != null
                          ? null
                          : _takePhoto,
                    ),
                  ],
                  if (_uploading) ...[
                    const SizedBox(height: 12),
                    Semantics(
                      liveRegion: true,
                      label: context.tr('proof_uploading'),
                      child: const LinearProgressIndicator(
                        key: Key('proof.progress'),
                      ),
                    ),
                  ],
                  if (error != null) ...[
                    const SizedBox(height: 12),
                    NoticeBox(
                      key: const Key('proof.uploadError'),
                      message: error,
                      tone: StatusTone.danger,
                      icon: Icons.error_outlined,
                    ),
                    const SizedBox(height: 8),
                    FleetoraButton(
                      key: const Key('proof.retry'),
                      label: context.tr('retry'),
                      icon: Icons.refresh_outlined,
                      variant: FleetoraButtonVariant.outline,
                      expand: true,
                      onPressed: _submit,
                    ),
                  ],
                ],
              ),
            ],
          ],
        ),
      ),
    );
  }
}
