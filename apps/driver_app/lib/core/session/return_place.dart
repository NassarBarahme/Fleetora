import 'package:flutter_riverpod/flutter_riverpod.dart';

/// OD-61 / OD-161: where the driver was when the server ended the session,
/// so a sign-in by the same driver returns there. In memory only (BR-123);
/// after a sign-out or for another driver, the app starts on Tasks. Only
/// in-app paths are kept (no sign-in or activation page, no outside URL).
class ReturnPlace {
  String? _path;
  String? _driverId;
  String? _signedInId;
  bool _signingOut = false;

  /// Called while signed in: who is signed in now. Any old place is void.
  void signedIn(String driverId) {
    _signedInId = driverId;
    _signingOut = false;
    _path = null;
    _driverId = null;
  }

  /// The driver chose to sign out: nothing is kept.
  void signingOut() {
    _signingOut = true;
    _path = null;
    _driverId = null;
  }

  /// The app left [path] because the session ended.
  void sessionEnded(String path) {
    final driverId = _signedInId;
    final inApp =
        path == '/home' ||
        path.startsWith('/home/') ||
        path == '/tasks' ||
        path.startsWith('/tasks/') ||
        path == '/profile';
    // The first page left wins: the router may also pass the tab's root.
    if (_signingOut || driverId == null || !inApp || _path != null) return;
    _path = path;
    _driverId = driverId;
  }

  /// The place to return to after [driverId] signed in, used once.
  String? take(String driverId) {
    final path = _driverId == driverId ? _path : null;
    _path = null;
    _driverId = null;
    return path;
  }
}

final returnPlaceProvider = Provider<ReturnPlace>((ref) => ReturnPlace());
