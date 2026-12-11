import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'app/app.dart';
import 'core/networking/resilience.dart';
import 'core/security/redact.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  // OD-162: errors reach the log redacted; release logs no stack traces.
  // OD-227: a crash-reporting vendor, once the owner chooses one, is one
  // `ErrorReporter` class passed here as `reporter:`. Until then nothing is
  // sent anywhere (the default `NoopErrorReporter`).
  installErrorReporting();
  // OD-161: the client's GET retries are the only automatic retries.
  runApp(
    const ProviderScope(retry: noProviderRetry, child: FleetoraDriverApp()),
  );
}
