import 'package:flutter/painting.dart';

import '../status/status.dart';

/// Foreground, background and border of one status tone.
class ToneColors {
  const ToneColors(this.foreground, this.background, this.border);
  final Color foreground;
  final Color background;
  final Color border;
}

/// OD-22 tokens from docs/product/DESIGN_SYSTEM.md (60/30/10 surfaces / navy / amber).
/// Amber is only for the one primary action and the active navigation indicator;
/// text on amber is always navy.
abstract final class FleetoraColors {
  static const background = Color(0xfff5f7fa);
  static const surface = Color(0xffffffff);
  static const navy = Color(0xff0b1f33);
  static const navyHover = Color(0xff16324f);
  static const navyMuted = Color(0xff9fb3c8);
  static const navyBorder = Color(0xff304559);
  static const amber = Color(0xfff5a524);
  static const amberPressed = Color(0xffe08e0b);
  static const primarySubtle = Color(0xffeaf0f6);
  static const primarySoft = Color(0xffdce6f0);
  static const mutedForeground = Color(0xff526579);
  static const border = Color(0xffe3eaf0);
  static const borderStrong = Color(0xffcbd5e1);
  static const focusRing = Color(0xff3273b5);
  static const danger = Color(0xffb42332);
  static const dangerHover = Color(0xff8e1c28);
  static const overlay = Color(0x8c0b1f33);

  static const success = ToneColors(
    Color(0xff166534),
    Color(0xffeaf6ef),
    Color(0xffc5e5d1),
  );
  static const warning = ToneColors(
    Color(0xff854d0e),
    Color(0xfffbf3e7),
    Color(0xffeed9b7),
  );
  static const dangerTone = ToneColors(
    danger,
    Color(0xfffceeef),
    Color(0xfff2c9cd),
  );
  static const info = ToneColors(
    Color(0xff1e40af),
    Color(0xffedf4fb),
    Color(0xffc9ddf1),
  );
  static const neutral = ToneColors(mutedForeground, background, borderStrong);

  static ToneColors toneColors(StatusTone tone) => switch (tone) {
    StatusTone.success => success,
    StatusTone.warning => warning,
    StatusTone.danger => dangerTone,
    StatusTone.info => info,
    StatusTone.neutral => neutral,
  };
}
