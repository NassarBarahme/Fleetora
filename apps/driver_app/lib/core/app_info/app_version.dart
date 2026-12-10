import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// The installed app's version and build number ("0.1.0 (1)"), from the
/// Android build config through a small channel in `MainActivity` (no
/// package). Null where the platform does not answer (tests, other
/// platforms); the Profile row then shows "—".
const appInfoChannel = MethodChannel('com.fleetora.driver/app_info');

final appVersionProvider = FutureProvider<String?>((ref) async {
  try {
    final info = await appInfoChannel.invokeMapMethod<String, Object?>(
      'version',
    );
    final name = info?['name'];
    final build = info?['build'];
    if (name is! String || name.isEmpty) return null;
    return build == null ? name : '$name ($build)';
  } on PlatformException {
    return null;
  } on MissingPluginException {
    return null;
  }
}, retry: (_, _) => null);
