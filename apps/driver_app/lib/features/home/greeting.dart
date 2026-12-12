import 'package:fleetora_core/fleetora_core.dart';

/// "صباح الخير" until 12:00 in Asia/Hebron, then "مساء الخير" (owner redesign
/// task). The hour comes from the core Hebron formatter (OD-124): its 12-hour
/// English form ends in AM before noon.
String greetingKey(DateTime now) => formatTime(now, 'en').endsWith('AM')
    ? 'home_greetingMorning'
    : 'home_greetingEvening';

/// The first word of the driver's name, for the greeting.
String firstName(String name) {
  final words = name.trim().split(RegExp(r'\s+'));
  return words.isEmpty ? '' : words.first;
}
