import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// Where a tracking number on the receive screen comes from (OD-229
/// decision 1.1, OD-233). Its [wire] value is sent as `source` with the
/// confirmation (DRIVER_API_V1 §10.3), so the history records the method.
abstract interface class ScanSource {
  /// `MANUAL` or `SCAN`.
  String get wire;

  /// Reads one number; null when the driver cancels or nothing was read.
  /// The text goes through the same field rules as typed input.
  Future<String?> read(BuildContext context);
}

/// Typed entry, the only source today: the driver types or pastes into the
/// field, so there is nothing to read here.
class ManualScanSource implements ScanSource {
  const ManualScanSource();

  @override
  String get wire => 'MANUAL';

  @override
  Future<String?> read(BuildContext context) async => null;
}

/// ─── CAMERA SCANNER HOOK (DRIVER_BACKLOG 40) ───────────────────────────
/// Null in this release: no scanner package and no camera permission. A
/// later branch overrides this provider with its [ScanSource] (`wire`
/// `SCAN`, asking for the camera only when Scan is tapped). The receive
/// screen then shows a Scan button next to the field, puts each number it
/// reads through the field's checks, and sends those numbers with `SCAN`.
/// Nothing else on the screen changes.
final cameraScanSourceProvider = Provider<ScanSource?>((ref) => null);
