import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

/// The dialer intent for an E.164 number (OD-40: links keep E.164). The
/// driver still presses call in the dialer.
Uri telUri(String e164) => Uri(scheme: 'tel', path: e164);

/// Opens the phone dialer for an E.164 number. Returns false when no app can
/// handle it.
final phoneLauncherProvider = Provider<Future<bool> Function(String e164)>(
  (ref) =>
      (e164) => launchUrl(telUri(e164)),
);
