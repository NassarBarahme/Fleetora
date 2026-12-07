import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

final localeProvider = NotifierProvider<LocaleController, Locale>(
  LocaleController.new,
);

/// Arabic by default (AR/EN with RTL).
class LocaleController extends Notifier<Locale> {
  @override
  Locale build() => const Locale('ar');
  void toggle() => state = Locale(state.languageCode == 'ar' ? 'en' : 'ar');
  void set(Locale locale) => state = locale;
}
