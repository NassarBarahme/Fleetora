import 'dart:async';

import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../app/localization/copy.dart';
import '../../app/localization/locale_state.dart';
import '../../core/errors/failure_message.dart';
import '../../core/session/driver_session.dart';
import '../../core/widgets/feedback.dart';

/// Phone + password sign-in (DRIVER_API_V1 §3.1).
class LoginPage extends ConsumerStatefulWidget {
  const LoginPage({super.key});
  @override
  ConsumerState<LoginPage> createState() => _LoginPageState();
}

class _LoginPageState extends ConsumerState<LoginPage> {
  final _form = GlobalKey<FormState>();
  final _phone = TextEditingController();
  final _password = TextEditingController();
  bool _obscure = true;
  bool _submitting = false;
  ApiFailure? _failure;
  int _secondsLeft = 0;
  Timer? _countdown;

  @override
  void dispose() {
    _countdown?.cancel();
    _phone.dispose();
    _password.dispose();
    super.dispose();
  }

  bool get _locked => _secondsLeft > 0;

  Future<void> _submit() async {
    if (_submitting || _locked) return;
    if (!(_form.currentState?.validate() ?? false)) return;
    setState(() {
      _submitting = true;
      _failure = null;
    });
    try {
      await ref
          .read(sessionProvider.notifier)
          .signInWithPhone(_phone.text.trim(), _password.text);
    } on ApiFailure catch (failure) {
      if (!mounted) return;
      setState(() => _failure = failure);
      final retryAfter = failure.retryAfterSeconds;
      if (failure.kind == FailureKind.rateLimited && retryAfter != null) {
        _startCountdown(retryAfter);
      }
    } on Object {
      if (mounted) {
        setState(() => _failure = const ApiFailure(FailureKind.server));
      }
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  /// 429: block resubmission until Retry-After has passed, showing the time left.
  void _startCountdown(int seconds) {
    _countdown?.cancel();
    _secondsLeft = seconds;
    _countdown = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (!mounted) {
        timer.cancel();
        return;
      }
      setState(() {
        _secondsLeft--;
        if (_secondsLeft <= 0) {
          timer.cancel();
          _failure = null;
        }
      });
    });
  }

  String? _validatePhone(String? value) {
    final text = value?.trim() ?? '';
    if (text.isEmpty) return context.tr('login_phoneRequired');
    if (normalizeMobilePhone(text) == null) {
      return context.tr('error_invalidPhone');
    }
    return null;
  }

  @override
  Widget build(BuildContext context) {
    final sessionEnded = ref.watch(sessionNoticeProvider);
    final failure = _failure;
    return Scaffold(
      appBar: AppBar(
        title: Text(context.tr('appName')),
        actions: [
          LanguageButton(
            color: FleetoraColors.surface,
            onPressed: ref.read(localeProvider.notifier).toggle,
          ),
        ],
      ),
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: AutofillGroup(
                child: Form(
                  key: _form,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      if (sessionEnded) ...[
                        NoticeBox(
                          message: context.tr('sessionEnded'),
                          tone: StatusTone.warning,
                        ),
                        const SizedBox(height: 16),
                      ],
                      Text(
                        context.tr('login_title'),
                        style: Theme.of(context).textTheme.headlineSmall,
                      ),
                      const SizedBox(height: 24),
                      TextFormField(
                        key: const Key('login.phone'),
                        controller: _phone,
                        keyboardType: TextInputType.phone,
                        // OD-40: phone numbers are always entered and shown LTR.
                        textDirection: TextDirection.ltr,
                        textInputAction: TextInputAction.next,
                        autofillHints: const [AutofillHints.telephoneNumber],
                        decoration: InputDecoration(
                          labelText: context.tr('login_phone'),
                          hintText: '059 123 4567',
                          hintTextDirection: TextDirection.ltr,
                        ),
                        validator: _validatePhone,
                      ),
                      const SizedBox(height: 16),
                      TextFormField(
                        key: const Key('login.password'),
                        controller: _password,
                        obscureText: _obscure,
                        textInputAction: TextInputAction.done,
                        autofillHints: const [AutofillHints.password],
                        onFieldSubmitted: (_) => _submit(),
                        decoration: InputDecoration(
                          labelText: context.tr('login_password'),
                          suffixIcon: IconButton(
                            tooltip: context.tr(
                              _obscure
                                  ? 'login_showPassword'
                                  : 'login_hidePassword',
                            ),
                            icon: Icon(
                              _obscure
                                  ? Icons.visibility_outlined
                                  : Icons.visibility_off_outlined,
                            ),
                            onPressed: () =>
                                setState(() => _obscure = !_obscure),
                          ),
                        ),
                        validator: (value) => (value ?? '').isEmpty
                            ? context.tr('login_passwordRequired')
                            : null,
                      ),
                      if (failure != null) ...[
                        const SizedBox(height: 16),
                        NoticeBox(
                          message: failureMessage(
                            failure,
                            context.tr,
                            keyOf: signInFailureKey,
                            secondsLeft: _locked ? _secondsLeft : null,
                          ),
                          tone: StatusTone.danger,
                          icon: Icons.error_outline,
                        ),
                      ],
                      const SizedBox(height: 24),
                      FilledButton(
                        key: const Key('login.submit'),
                        onPressed: _submitting || _locked ? null : _submit,
                        style: FilledButton.styleFrom(
                          minimumSize: const Size.fromHeight(48),
                        ),
                        child: _submitting
                            ? const SizedBox.square(
                                dimension: 20,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                ),
                              )
                            : Text(context.tr('login_submit')),
                      ),
                      const SizedBox(height: 8),
                      TextButton(
                        onPressed: () => context.go('/activation'),
                        child: Text(context.tr('login_activateLink')),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
