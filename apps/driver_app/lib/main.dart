import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'app/app.dart';
import 'core/networking/resilience.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  // OD-161: the client's GET retries are the only automatic retries.
  runApp(
    const ProviderScope(retry: noProviderRetry, child: FleetoraDriverApp()),
  );
}
