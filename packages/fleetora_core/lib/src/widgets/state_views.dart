import 'package:flutter/material.dart';

import '../theme/fleetora_colors.dart';
import 'fleetora_button.dart';

/// The single action an Empty or Error state may offer.
class StateAction {
  const StateAction({required this.label, required this.onPressed, this.icon});
  final String label;
  final VoidCallback onPressed;
  final IconData? icon;
}

/// OD-129 Loading: a polite announcement with a visible label. Under reduced
/// motion no spinner animates. Never shown after a failure.
class LoadingState extends StatelessWidget {
  const LoadingState({super.key, required this.label});
  final String label;

  @override
  Widget build(BuildContext context) {
    final reduced = MediaQuery.maybeDisableAnimationsOf(context) ?? false;
    return Semantics(
      key: const Key('loadingState'),
      container: true,
      liveRegion: true,
      label: label,
      child: ExcludeSemantics(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (reduced)
                const Icon(
                  Icons.hourglass_empty_outlined,
                  color: FleetoraColors.mutedForeground,
                )
              else
                const SizedBox.square(
                  dimension: 28,
                  child: CircularProgressIndicator(strokeWidth: 3),
                ),
              const SizedBox(height: 12),
              Text(
                label,
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.bodyMedium
                    ?.copyWith(color: FleetoraColors.mutedForeground),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// OD-129 Empty: explains the absence and offers at most one authorized
/// action. Never used for a failed fetch (use [ErrorState]).
class EmptyState extends StatelessWidget {
  const EmptyState({super.key, required this.title, this.hint, this.action});
  final String title;
  final String? hint;
  final StateAction? action;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final action = this.action;
    return Padding(
      padding: const EdgeInsets.all(24),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Icon(
            Icons.inbox_outlined,
            size: 32,
            color: FleetoraColors.mutedForeground,
          ),
          const SizedBox(height: 12),
          Text(
            title,
            textAlign: TextAlign.center,
            style: text.titleSmall?.copyWith(color: FleetoraColors.navy),
          ),
          if (hint != null) ...[
            const SizedBox(height: 4),
            Text(
              hint!,
              textAlign: TextAlign.center,
              style: text.bodyMedium?.copyWith(
                color: FleetoraColors.mutedForeground,
              ),
            ),
          ],
          if (action != null) ...[
            const SizedBox(height: 16),
            FleetoraButton(
              label: action.label,
              icon: action.icon,
              onPressed: action.onPressed,
            ),
          ],
        ],
      ),
    );
  }
}

/// OD-129 Error: what happened and what to do, from localized copy only (never
/// a raw infrastructure message). [action] is a safe retry for reads; after an
/// uncertain write, offer "reload the record", never a blind retry.
class ErrorState extends StatelessWidget {
  const ErrorState({super.key, required this.message, this.action});
  final String message;
  final StateAction? action;

  @override
  Widget build(BuildContext context) {
    final colors = FleetoraColors.dangerTone;
    final action = this.action;
    return Padding(
      padding: const EdgeInsets.all(24),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Semantics(
            key: const Key('errorState'),
            container: true,
            liveRegion: true,
            child: DecoratedBox(
              decoration: BoxDecoration(
                color: colors.background,
                border: Border.all(color: colors.border),
                borderRadius: BorderRadius.circular(8),
              ),
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Icon(
                      Icons.error_outlined,
                      color: colors.foreground,
                      size: 20,
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        message,
                        style: Theme.of(context).textTheme.bodyMedium
                            ?.copyWith(color: colors.foreground),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
          if (action != null) ...[
            const SizedBox(height: 16),
            FleetoraButton(
              label: action.label,
              icon: action.icon,
              onPressed: action.onPressed,
            ),
          ],
        ],
      ),
    );
  }
}
