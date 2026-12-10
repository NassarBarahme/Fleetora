import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';

import '../../app/localization/copy.dart';
import '../errors/failure_message.dart';
import 'a11y.dart';

/// Inline message announced to screen readers.
class NoticeBox extends StatelessWidget {
  const NoticeBox({
    super.key,
    required this.message,
    this.tone = StatusTone.info,
    this.icon = Icons.info_outlined,
  });
  final String message;
  final StatusTone tone;
  final IconData icon;

  @override
  Widget build(BuildContext context) {
    final colors = FleetoraColors.toneColors(tone);
    return Semantics(
      liveRegion: true,
      child: Container(
        width: double.infinity,
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: colors.background,
          border: Border.all(color: colors.border),
          borderRadius: BorderRadius.circular(8),
        ),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Icon(icon, color: colors.foreground, size: 20),
            const SizedBox(width: 8),
            Expanded(
              child: Text(message, style: TextStyle(color: colors.foreground)),
            ),
          ],
        ),
      ),
    );
  }
}

/// Failed read: the core [ErrorState] with mapped copy and a safe retry.
/// Unknown errors show the generic server copy; raw messages never show.
class ErrorView extends StatelessWidget {
  const ErrorView({super.key, required this.error, required this.onRetry});
  final Object error;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    final failure = error is ApiFailure
        ? error as ApiFailure
        : const ApiFailure(FailureKind.server);
    return Center(
      child: ErrorState(
        message: failureMessage(failure, context.tr),
        action: StateAction(
          label: context.tr('retry'),
          icon: Icons.refresh_outlined,
          onPressed: onRetry,
        ),
      ),
    );
  }
}

/// Phone in the OD-40 national grouped format, always left-to-right.
class PhoneText extends StatelessWidget {
  const PhoneText(this.value, {super.key, this.style});
  final String? value;
  final TextStyle? style;

  @override
  Widget build(BuildContext context) => Text(
    formatPhoneDisplay(value),
    textDirection: TextDirection.ltr,
    style: style,
  );
}

/// Money from the server decimal string (OD-123), always left-to-right; read
/// with the currency's name ("117 shekels"), not its sign or code.
class MoneyText extends StatelessWidget {
  const MoneyText(this.amount, this.currency, {super.key, this.style});
  final String amount;
  final String currency;
  final TextStyle? style;

  @override
  Widget build(BuildContext context) => Text(
    formatMoney(amount, currency),
    textDirection: TextDirection.ltr,
    semanticsLabel: moneySemantics(context, amount, currency),
    style: style,
  );
}

/// Language switch label is the other language's name.
class LanguageButton extends StatelessWidget {
  const LanguageButton({super.key, required this.onPressed, this.color});
  final VoidCallback onPressed;
  final Color? color;

  @override
  Widget build(BuildContext context) => TextButton.icon(
    onPressed: onPressed,
    style: TextButton.styleFrom(foregroundColor: color),
    icon: const Icon(Icons.translate_outlined),
    // The other language's name, read by TalkBack in that language.
    label: Text.rich(
      TextSpan(
        text: context.tr('language'),
        locale: Locale(context.localeName == 'ar' ? 'en' : 'ar'),
      ),
    ),
  );
}
