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
import 'proof_devices.dart';

/// OD-237: a photo kept longer than this while the app is in the background
/// is discarded on return (privacy), and must be taken again.
const proofBackgroundLimit = Duration(seconds: 60);

enum _Phase {
  checking,
  rationale,
  denied,
  blocked,
  unavailable,
  starting,
  live,
  processing,
  review,
}

/// The in-app camera for the delivery photo (DESIGN_SYSTEM_MOBILE §17.2):
/// the app's own rationale before the system prompt, denied and blocked
/// states with Open settings, a calm "no camera" state, the back camera with
/// a 64dp capture button and a flash toggle when the phone has one, then a
/// preview with Retake and Use photo. The photo is compressed on the phone
/// (1280 px, JPEG ~80, no metadata) and returned as bytes; it is never
/// written to the gallery or kept in a file. Pops null when cancelled.
class ProofCameraPage extends ConsumerStatefulWidget {
  const ProofCameraPage({super.key});

  @override
  ConsumerState<ProofCameraPage> createState() => _ProofCameraPageState();
}

class _ProofCameraPageState extends ConsumerState<ProofCameraPage> {
  _Phase _phase = _Phase.checking;
  ProofCamera? _camera;
  bool _flash = false;
  Uint8List? _photo;
  String? _error;
  DateTime? _pausedAt;
  late final AppLifecycleListener _lifecycle;

  @override
  void initState() {
    super.initState();
    _lifecycle = AppLifecycleListener(onPause: _onPause, onResume: _onResume);
    unawaited(_check());
  }

  @override
  void dispose() {
    _lifecycle.dispose();
    _discard();
    unawaited(_camera?.dispose());
    super.dispose();
  }

  /// The camera is released in the background; a held photo times out.
  void _onPause() {
    _pausedAt = ref.read(clockProvider)();
    if (_phase == _Phase.live) {
      unawaited(_camera?.dispose());
      _camera = null;
      _phase = _Phase.starting;
    }
  }

  void _onResume() {
    final pausedAt = _pausedAt;
    _pausedAt = null;
    if (!mounted) return;
    if (_photo != null &&
        pausedAt != null &&
        ref.read(clockProvider)().difference(pausedAt) > proofBackgroundLimit) {
      _discard();
      setState(() {
        _error = context.tr('proof_photoExpired');
        _phase = _Phase.starting;
      });
    }
    if (_phase == _Phase.starting) unawaited(_start());
    if (_phase == _Phase.denied ||
        _phase == _Phase.blocked ||
        _phase == _Phase.rationale) {
      unawaited(_check());
    }
  }

  void _discard() {
    final photo = _photo;
    if (photo != null) {
      // Overwrite the only copy before letting it go.
      photo.fillRange(0, photo.length, 0);
      _photo = null;
    }
  }

  Future<void> _check() async {
    final access = await ref.read(cameraPermissionProvider).status();
    if (!mounted) return;
    switch (access) {
      case CameraAccess.granted:
        await _start();
      case CameraAccess.denied:
        setState(
          () => _phase = _phase == _Phase.denied
              ? _Phase.denied
              : _Phase.rationale,
        );
      case CameraAccess.permanentlyDenied:
        setState(() => _phase = _Phase.blocked);
    }
  }

  Future<void> _ask() async {
    final access = await ref.read(cameraPermissionProvider).request();
    if (!mounted) return;
    switch (access) {
      case CameraAccess.granted:
        await _start();
      case CameraAccess.denied:
        setState(() => _phase = _Phase.denied);
      case CameraAccess.permanentlyDenied:
        setState(() => _phase = _Phase.blocked);
    }
  }

  Future<void> _start() async {
    setState(() => _phase = _Phase.starting);
    final camera = ref.read(proofCameraProvider)();
    try {
      await camera.initialize();
    } on Object catch (error, stack) {
      // Never a crash: no camera, a busy camera or a plugin error (redacted log, OD-162).
      reportError(error, stack, source: 'proof-camera');
      await camera.dispose();
      if (mounted) setState(() => _phase = _Phase.unavailable);
      return;
    }
    if (!mounted) {
      await camera.dispose();
      return;
    }
    setState(() {
      _camera = camera;
      _flash = false;
      _phase = _Phase.live;
    });
  }

  Future<void> _capture() async {
    final camera = _camera;
    if (camera == null || _phase != _Phase.live) return;
    setState(() {
      _phase = _Phase.processing;
      _error = null;
    });
    try {
      final raw = await camera.capture();
      final photo = await ref.read(photoCompressorProvider).compress(raw);
      // The uncompressed capture is wiped; never the photo itself.
      if (!identical(raw, photo)) raw.fillRange(0, raw.length, 0);
      if (!mounted) return;
      setState(() {
        _photo = photo;
        _phase = _Phase.review;
      });
    } on Object catch (error, stack) {
      reportError(error, stack, source: 'proof-capture');
      if (!mounted) return;
      setState(() {
        _error = context.tr('proof_captureFailed');
        _phase = _Phase.live;
      });
    }
  }

  void _retake() => setState(() {
    _discard();
    _phase = _camera == null ? _Phase.starting : _Phase.live;
    if (_camera == null) unawaited(_start());
  });

  void _use() {
    final photo = _photo;
    if (photo == null) return;
    // Handed over, not copied: the proof screen owns the only copy now.
    _photo = null;
    Navigator.of(context).pop(photo);
  }

  @override
  Widget build(BuildContext context) {
    final live = _phase == _Phase.live || _phase == _Phase.processing;
    return Scaffold(
      backgroundColor: live || _phase == _Phase.review
          ? FleetoraColors.navy
          : null,
      appBar: AppBar(
        title: Text(
          context.tr(
            _phase == _Phase.review ? 'proof_reviewTitle' : 'proof_cameraTitle',
          ),
        ),
        leading: IconButton(
          key: const Key('camera.cancel'),
          tooltip: context.tr('cancel'),
          icon: const Icon(Icons.close_outlined),
          onPressed: () => Navigator.of(context).pop(),
        ),
      ),
      body: SafeArea(child: _body(context)),
    );
  }

  Widget _body(BuildContext context) => switch (_phase) {
    _Phase.checking || _Phase.starting => Center(
      child: LoadingState(label: context.tr('proof_cameraStarting')),
    ),
    _Phase.rationale => _Explain(
      key: const Key('camera.rationale'),
      icon: Icons.photo_camera_outlined,
      title: context.tr('proof_rationaleTitle'),
      body: context.tr('proof_rationaleBody'),
      primary: (context.tr('proof_rationaleContinue'), _ask),
    ),
    _Phase.denied => _Explain(
      key: const Key('camera.denied'),
      icon: Icons.no_photography_outlined,
      title: context.tr('proof_deniedTitle'),
      body: context.tr('proof_deniedBody'),
      primary: (context.tr('proof_askAgain'), _ask),
      secondary: (
        context.tr('proof_openSettings'),
        () => unawaited(ref.read(cameraPermissionProvider).openSettings()),
      ),
    ),
    _Phase.blocked => _Explain(
      key: const Key('camera.blocked'),
      icon: Icons.no_photography_outlined,
      title: context.tr('proof_blockedTitle'),
      body: context.tr('proof_blockedBody'),
      primary: (
        context.tr('proof_openSettings'),
        () => unawaited(ref.read(cameraPermissionProvider).openSettings()),
      ),
    ),
    _Phase.unavailable => _Explain(
      key: const Key('camera.unavailable'),
      icon: Icons.no_photography_outlined,
      title: context.tr('proof_unavailableTitle'),
      body: context.tr('proof_unavailableBody'),
      primary: (context.tr('proof_back'), () => Navigator.of(context).pop()),
    ),
    _Phase.live || _Phase.processing => _live(context),
    _Phase.review => _review(context),
  };

  Widget _live(BuildContext context) {
    final camera = _camera;
    final busy = _phase == _Phase.processing;
    final error = _error;
    return Column(
      children: [
        Expanded(
          child: Semantics(
            label: context.tr('proof_previewLabel'),
            child: ClipRect(child: Center(child: camera?.preview())),
          ),
        ),
        if (error != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(Gaps.screen, 8, Gaps.screen, 0),
            child: NoticeBox(
              message: error,
              tone: StatusTone.danger,
              icon: Icons.error_outlined,
            ),
          ),
        Padding(
          padding: const EdgeInsets.all(Gaps.screen),
          child: Row(
            children: [
              // Start: flash, only when the phone has one.
              SizedBox(
                width: 64,
                child: camera != null && camera.hasFlash
                    ? IconButton(
                        key: const Key('camera.flash'),
                        isSelected: _flash,
                        color: FleetoraColors.surface,
                        tooltip: context.tr(
                          _flash ? 'proof_flashOff' : 'proof_flashOn',
                        ),
                        icon: Icon(
                          _flash
                              ? Icons.flash_on_outlined
                              : Icons.flash_off_outlined,
                        ),
                        onPressed: busy
                            ? null
                            : () async {
                                final next = !_flash;
                                await camera.setFlash(next);
                                if (mounted) setState(() => _flash = next);
                              },
                      )
                    : null,
              ),
              Expanded(
                child: Center(
                  child: Semantics(
                    button: true,
                    label: context.tr('proof_capture'),
                    excludeSemantics: true,
                    onTap: busy ? null : _capture,
                    child: GestureDetector(
                      key: const Key('camera.capture'),
                      onTap: busy ? null : _capture,
                      child: Container(
                        width: 64,
                        height: 64,
                        decoration: BoxDecoration(
                          shape: BoxShape.circle,
                          color: busy
                              ? FleetoraColors.mutedForeground
                              : FleetoraColors.amber,
                          border: Border.all(
                            color: FleetoraColors.surface,
                            width: 4,
                          ),
                        ),
                        child: busy
                            ? const Padding(
                                padding: EdgeInsets.all(18),
                                child: CircularProgressIndicator(
                                  strokeWidth: 3,
                                  color: FleetoraColors.surface,
                                ),
                              )
                            : const Icon(
                                Icons.photo_camera_outlined,
                                color: FleetoraColors.navy,
                              ),
                      ),
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 64),
            ],
          ),
        ),
      ],
    );
  }

  Widget _review(BuildContext context) {
    final photo = _photo!;
    return Column(
      children: [
        Expanded(
          child: Semantics(
            image: true,
            label: context.tr('proof_reviewLabel'),
            child: Center(
              child: Image.memory(
                photo,
                key: const Key('camera.review'),
                fit: BoxFit.contain,
                gaplessPlayback: true,
                // Decoded for the screen only; nothing is kept in a cache file.
                excludeFromSemantics: true,
              ),
            ),
          ),
        ),
        Container(
          width: double.infinity,
          color: FleetoraColors.surface,
          padding: const EdgeInsets.all(Gaps.screen),
          child: Wrap(
            spacing: 8,
            runSpacing: 8,
            alignment: WrapAlignment.center,
            children: [
              FleetoraButton(
                key: const Key('camera.retake'),
                label: context.tr('proof_retake'),
                icon: Icons.refresh_outlined,
                variant: FleetoraButtonVariant.outline,
                onPressed: _retake,
              ),
              FleetoraButton(
                key: const Key('camera.use'),
                label: context.tr('proof_usePhoto'),
                icon: Icons.check_outlined,
                variant: FleetoraButtonVariant.primary,
                onPressed: _use,
              ),
            ],
          ),
        ),
      ],
    );
  }
}

/// One explanation state: icon, title (a header), one paragraph, actions.
class _Explain extends StatelessWidget {
  const _Explain({
    super.key,
    required this.icon,
    required this.title,
    required this.body,
    required this.primary,
    this.secondary,
  });
  final IconData icon;
  final String title;
  final String body;
  final (String, VoidCallback) primary;
  final (String, VoidCallback)? secondary;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final secondary = this.secondary;
    return ListView(
      padding: const EdgeInsets.all(Gaps.screen * 1.5),
      children: [
        const SizedBox(height: 24),
        Icon(icon, size: 48, color: FleetoraColors.navy),
        const SizedBox(height: 16),
        Semantics(
          header: true,
          child: Text(
            title,
            textAlign: TextAlign.center,
            style: text.titleLarge,
          ),
        ),
        const SizedBox(height: 8),
        Text(
          body,
          textAlign: TextAlign.center,
          style: text.bodyMedium?.copyWith(
            color: FleetoraColors.mutedForeground,
          ),
        ),
        const SizedBox(height: 24),
        FleetoraButton(
          label: primary.$1,
          onPressed: primary.$2,
          variant: FleetoraButtonVariant.primary,
          expand: true,
        ),
        if (secondary != null) ...[
          const SizedBox(height: 8),
          FleetoraButton(
            label: secondary.$1,
            onPressed: secondary.$2,
            variant: FleetoraButtonVariant.outline,
            expand: true,
          ),
        ],
      ],
    );
  }
}
