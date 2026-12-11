import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// The installed app's version and build number ("0.1.0 (1)"), from the
/// Android build config through a small channel in `MainActivity` (no
/// package). Null where the platform does not answer (tests, other
/// platforms); the Profile row then shows "—" and the update gate never
/// blocks (it fails open, OD-177).
const appInfoChannel = MethodChannel('com.fleetora.driver/app_info');

/// The installed version: [name] is the semantic version ("0.1.0"),
/// [build] the build number when the platform reports one.
typedef InstalledVersion = ({String name, String? build});

final installedVersionProvider = FutureProvider<InstalledVersion?>((ref) async {
  try {
    final info = await appInfoChannel.invokeMapMethod<String, Object?>(
      'version',
    );
    final name = info?['name'];
    final build = info?['build'];
    if (name is! String || name.isEmpty) return null;
    return (name: name, build: build?.toString());
  } on PlatformException {
    return null;
  } on MissingPluginException {
    return null;
  }
}, retry: (_, _) => null);

/// "0.1.0 (1)" for the Profile row; null when unknown.
final appVersionProvider = FutureProvider<String?>((ref) async {
  final installed = await ref.watch(installedVersionProvider.future);
  if (installed == null) return null;
  final build = installed.build;
  return build == null ? installed.name : '${installed.name} ($build)';
}, retry: (_, _) => null);
