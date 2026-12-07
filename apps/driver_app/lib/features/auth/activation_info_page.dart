import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../app/localization/copy.dart';

/// Activation stays on the web in v1 (DRIVER_API_V1 §3.1): the invitation
/// link opens `/driver/activate` in a browser. This screen only explains it.
class ActivationInfoPage extends StatelessWidget {
  const ActivationInfoPage({super.key});

  @override
  Widget build(BuildContext context) {
    final steps = ['activation_step1', 'activation_step2', 'activation_step3'];
    return Scaffold(
      appBar: AppBar(
        title: Text(context.tr('activation_title')),
        leading: BackButton(onPressed: () => context.go('/login')),
      ),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(24),
          children: [
            for (final (index, step) in steps.indexed)
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: CircleAvatar(child: Text('${index + 1}')),
                title: Text(context.tr(step)),
              ),
            const SizedBox(height: 8),
            Text(
              context.tr('activation_expiry'),
              style: Theme.of(context).textTheme.bodyMedium,
            ),
            const SizedBox(height: 24),
            FleetoraButton(
              label: context.tr('activation_back'),
              onPressed: () => context.go('/login'),
            ),
          ],
        ),
      ),
    );
  }
}
