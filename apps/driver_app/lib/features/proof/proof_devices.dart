import 'dart:io';

import 'package:camera/camera.dart' as cam;
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:permission_handler/permission_handler.dart';

/// The upload limit of DRIVER_API_V1 §11.2.
const proofMaxBytes = 1572864;

/// The long side and JPEG quality the phone sends (OD-235).
const proofMaxSide = 1280;
const proofQuality = 80;

/// The camera of the proof screen, behind an interface so tests never need
/// a real camera (OD-237).
abstract interface class ProofCamera {
  /// Throws [ProofCameraUnavailable] when the phone has no back camera.
  Future<void> initialize();
  Widget preview();
  bool get hasFlash;
  Future<void> setFlash(bool on);

  /// The photo as JPEG bytes; the plugin's temporary file is deleted at once.
  Future<Uint8List> capture();
  Future<void> dispose();
}

class ProofCameraUnavailable implements Exception {
  const ProofCameraUnavailable();
}

/// The official camera package (flutter.dev), back camera, no audio.
class PluginProofCamera implements ProofCamera {
  cam.CameraController? _controller;
  bool _flash = false;

  @override
  Future<void> initialize() async {
    final cameras = await cam.availableCameras();
    final back = cameras.where(
      (c) => c.lensDirection == cam.CameraLensDirection.back,
    );
    if (back.isEmpty) throw const ProofCameraUnavailable();
    final controller = cam.CameraController(
      back.first,
      cam.ResolutionPreset.high,
      enableAudio: false,
      imageFormatGroup: cam.ImageFormatGroup.jpeg,
    );
    _controller = controller;
    await controller.initialize();
    try {
      await controller.setFlashMode(cam.FlashMode.off);
      _flash = true;
    } on Object {
      _flash = false;
    }
  }

  @override
  Widget preview() {
    final controller = _controller;
    return controller == null
        ? const SizedBox.shrink()
        : cam.CameraPreview(controller);
  }

  @override
  bool get hasFlash => _flash;

  @override
  Future<void> setFlash(bool on) async =>
      _controller?.setFlashMode(on ? cam.FlashMode.always : cam.FlashMode.off);

  @override
  Future<Uint8List> capture() async {
    final controller = _controller;
    if (controller == null) throw const ProofCameraUnavailable();
    final file = await controller.takePicture();
    try {
      return await file.readAsBytes();
    } finally {
      // OD-237: the photo lives in memory only; the plugin's file goes now.
      await _deleteQuietly(file.path);
    }
  }

  @override
  Future<void> dispose() async {
    final controller = _controller;
    _controller = null;
    await controller?.dispose();
  }
}

Future<void> _deleteQuietly(String path) async {
  try {
    await File(path).delete();
  } on Object {
    // Already gone: nothing to clean.
  }
}

enum CameraAccess { granted, denied, permanentlyDenied }

/// The camera permission, behind an interface (tests use a fake).
abstract interface class CameraPermissionService {
  Future<CameraAccess> status();

  /// Shows the system prompt (after the app's own rationale).
  Future<CameraAccess> request();
  Future<bool> openSettings();
}

CameraAccess _access(PermissionStatus status) => switch (status) {
  PermissionStatus.granted || PermissionStatus.limited => CameraAccess.granted,
  PermissionStatus.permanentlyDenied ||
  PermissionStatus.restricted => CameraAccess.permanentlyDenied,
  _ => CameraAccess.denied,
};

/// permission_handler, already a dependency (location sharing).
class PluginCameraPermission implements CameraPermissionService {
  const PluginCameraPermission();
  @override
  Future<CameraAccess> status() async =>
      _access(await Permission.camera.status);
  @override
  Future<CameraAccess> request() async =>
      _access(await Permission.camera.request());
  @override
  Future<bool> openSettings() => openAppSettings();
}

/// Down-scales and re-encodes a photo on the phone: at most [proofMaxSide] on
/// the long side, JPEG quality [proofQuality], no EXIF or location.
abstract interface class PhotoCompressor {
  Future<Uint8List> compress(Uint8List jpeg);
}

class PhotoTooLarge implements Exception {
  const PhotoTooLarge();
}

/// Android `Bitmap.compress` through the app's own channel (MainActivity):
/// a re-encoded bitmap carries no EXIF, so the location is never sent.
class ChannelPhotoCompressor implements PhotoCompressor {
  const ChannelPhotoCompressor([
    this.channel = const MethodChannel('com.fleetora.driver/photo'),
  ]);
  final MethodChannel channel;

  @override
  Future<Uint8List> compress(Uint8List jpeg) async {
    final out = await channel.invokeMethod<Uint8List>('compressJpeg', {
      'bytes': jpeg,
      'maxSide': proofMaxSide,
      'quality': proofQuality,
    });
    return checkedJpeg(out);
  }
}

/// Only a JPEG under the upload limit leaves the phone.
Uint8List checkedJpeg(Uint8List? bytes) {
  if (bytes == null ||
      bytes.length < 4 ||
      bytes[0] != 0xff ||
      bytes[1] != 0xd8 ||
      bytes[2] != 0xff) {
    throw const FormatException('Not a JPEG');
  }
  if (bytes.length > proofMaxBytes) throw const PhotoTooLarge();
  return bytes;
}

final proofCameraProvider = Provider<ProofCamera Function()>(
  (ref) => PluginProofCamera.new,
);
final cameraPermissionProvider = Provider<CameraPermissionService>(
  (ref) => const PluginCameraPermission(),
);
final photoCompressorProvider = Provider<PhotoCompressor>(
  (ref) => const ChannelPhotoCompressor(),
);
