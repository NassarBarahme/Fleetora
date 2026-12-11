import 'dart:async';

import 'package:fleetora_core/fleetora_core.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../core/session/driver_session.dart';
import '../core/session/return_place.dart';
import '../core/widgets/feedback.dart';
import '../features/auth/activation_info_page.dart';
import '../features/app_config/app_config.dart';
import '../features/custody/receive_page.dart';
import '../features/auth/login_page.dart';
import '../features/history/data/history.dart';
import '../features/history/history_details_page.dart';
import '../features/history/history_page.dart';
import '../features/location/sharing_controller.dart';
import '../features/profile/profile_page.dart';
import '../features/tasks/data/tasks_repository.dart';
import '../features/tasks/task_details_page.dart';
import '../features/tasks/tasks_page.dart';
import 'driver_shell.dart';
import 'localization/copy.dart';
import 'localization/generated/app_localizations.dart';
import 'localization/locale_state.dart';

const _publicPaths = {'/login', '/activation'};

/// Where the session state sends [path]; null keeps it.
String? sessionRedirect(
  AsyncValue<Object?> session,
  String path, {
  required bool offboarded,
}) {
  final signedIn = session.asData?.value != null;
  if (!signedIn && (session.isLoading || session.hasError)) {
    return path == '/session' ? null : '/session';
  }
  if (!signedIn) return _publicPaths.contains(path) ? null : '/login';
  // OD-118: an offboarded driver is fully denied; only sign-out remains.
  if (offboarded) return path == '/offboarded' ? null : '/offboarded';
  if (_publicPaths.contains(path) ||
      path == '/session' ||
      path == '/offboarded' ||
      path == '/') {
    return '/tasks';
  }
  return null;
}

final routerProvider = Provider<GoRouter>((ref) {
  final changes = ValueNotifier<int>(0);
  ref.listen(sessionProvider, (_, _) => changes.value++);
  final place = ref.read(returnPlaceProvider);
  late final GoRouter router;
  router = GoRouter(
    initialLocation: '/tasks',
    refreshListenable: changes,
    redirect: (context, state) {
      final session = ref.read(sessionProvider);
      final path = state.uri.path;
      final identity = session.asData?.value;
      final target = sessionRedirect(
        session,
        path,
        offboarded: identity?.offboarded ?? false,
      );
      if (identity == null) {
        // Leaving an in-app page because the session ended (OD-61). Task
        // details is pushed over the list: keep the page on top.
        if (target == '/login') {
          final shown = router.routerDelegate.currentConfiguration;
          place.sessionEnded(shown.isEmpty ? path : shown.last.matchedLocation);
        }
        return target;
      }
      if (target == '/tasks' && _publicPaths.contains(path)) {
        final back = place.take(identity.id);
        place.signedIn(identity.id);
        return back ?? target;
      }
      place.signedIn(identity.id);
      return target;
    },
    routes: [
      GoRoute(path: '/login', builder: (_, _) => const LoginPage()),
      GoRoute(
        path: '/activation',
        builder: (_, _) => const ActivationInfoPage(),
      ),
      GoRoute(path: '/session', builder: (_, _) => const _SessionPage()),
      GoRoute(path: '/offboarded', builder: (_, _) => const _OffboardedPage()),
      StatefulShellRoute.indexedStack(
        builder: (_, _, shell) => DriverShell(navigationShell: shell),
        branches: [
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/tasks',
                builder: (_, _) => const TasksPage(),
                routes: [
                  // Before ':id', which would otherwise match "receive".
                  GoRoute(
                    path: 'receive',
                    builder: (_, state) => ReceivePage(
                      initialNumber: state.uri.queryParameters['number'],
                    ),
                  ),
                  GoRoute(
                    path: ':id',
                    builder: (_, state) =>
                        TaskDetailsPage(id: state.pathParameters['id']!),
                  ),
                ],
              ),
            ],
          ),
          // OD-174: History between Tasks and Profile.
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/history',
                builder: (_, _) => const HistoryPage(),
                routes: [
                  GoRoute(
                    path: 'entry',
                    builder: (_, state) {
                      // In memory only: the entry travels with the route.
                      final extra = state.extra;
                      return HistoryDetailsPage(
                        item: extra is HistoryItem ? extra : null,
                      );
                    },
                  ),
                ],
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(path: '/profile', builder: (_, _) => const ProfilePage()),
            ],
          ),
        ],
      ),
    ],
    errorBuilder: (context, _) =>
        Scaffold(body: Center(child: Text(context.tr('notFoundPage')))),
  );
  ref.onDispose(() {
    router.dispose();
    changes.dispose();
  });
  return router;
});

/// Restoring the stored session, or a restore that failed (e.g. offline).
class _SessionPage extends ConsumerWidget {
  const _SessionPage();
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final session = ref.watch(sessionProvider);
    return Scaffold(
      body: SafeArea(
        child: session.hasError && !session.isLoading
            ? ErrorView(
                error: session.error!,
                onRetry: () => ref.invalidate(sessionProvider),
              )
            : Center(child: LoadingState(label: context.tr('loading'))),
      ),
    );
  }
}

class _OffboardedPage extends ConsumerWidget {
  const _OffboardedPage();
  @override
  Widget build(BuildContext context, WidgetRef ref) => Scaffold(
    appBar: AppBar(title: Text(context.tr('appName'))),
    body: SafeArea(
      child: Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(
                Icons.block_outlined,
                size: 48,
                color: FleetoraColors.danger,
              ),
              const SizedBox(height: 16),
              Text(
                context.tr('offboardedTitle'),
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.titleLarge,
              ),
              const SizedBox(height: 8),
              Text(context.tr('offboardedBody'), textAlign: TextAlign.center),
              const SizedBox(height: 24),
              FleetoraButton(
                label: context.tr('signOut'),
                icon: Icons.logout_outlined,
                onPressed: ref.read(sessionProvider.notifier).logout,
              ),
            ],
          ),
        ),
      ),
    ),
  );
}

class FleetoraDriverApp extends ConsumerStatefulWidget {
  const FleetoraDriverApp({super.key});
  @override
  ConsumerState<FleetoraDriverApp> createState() => _FleetoraDriverAppState();
}

class _FleetoraDriverAppState extends ConsumerState<FleetoraDriverApp>
    with WidgetsBindingObserver {
  /// The app went to the background; on return, re-read from the server.
  bool _wasPaused = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    // OD-177: the app configuration after every sign-in (in memory only).
    // Without a valid configuration nothing is read at all (OD-162).
    if (!_configured) return;
    ref.listenManual(
      sessionProvider.select((session) => session.asData?.value?.id),
      (_, driverId) {
        if (driverId != null) {
          unawaited(ref.read(driverAppConfigProvider.notifier).refreshIfDue());
        }
      },
      fireImmediately: true,
    );
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  bool get _configured =>
      ref.read(appConfigProvider) != null &&
      ref.read(tasksSourceProvider) != null;

  /// Picks up suspension or offboarding that happened while in the background.
  /// OD-161: an open parcel is re-read too, so an action that was in flight
  /// when the app went away shows its real outcome (the revision is the
  /// truth); nothing is stored or replayed (BR-123).
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.paused) _wasPaused = true;
    // Only after the app was really in the background: the notification
    // shade or a system dialog (inactive, then resumed) re-reads nothing.
    if (state == AppLifecycleState.resumed && _configured && _wasPaused) {
      _wasPaused = false;
      ref.invalidate(parcelDetailProvider);
      unawaited(ref.read(sessionProvider.notifier).refreshIdentity());
      // OD-177: at most once per 5 minutes; a failure never blocks.
      unawaited(ref.read(driverAppConfigProvider.notifier).refreshIfDue());
      // OD-138: restore or re-check sharing after the app was in the background.
      if (ref.read(tasksSourceProvider) == TasksSource.api &&
          ref.read(sessionProvider).asData?.value != null) {
        unawaited(ref.read(sharingProvider.notifier).restore());
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final locale = ref.watch(localeProvider);
    final theme = FleetoraTheme.light(languageCode: locale.languageCode);
    if (ref.watch(appConfigProvider) == null ||
        ref.watch(tasksSourceProvider) == null) {
      return MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: theme,
        locale: locale,
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: const ConfigurationErrorPage(),
      );
    }
    return MaterialApp.router(
      debugShowCheckedModeBanner: false,
      onGenerateTitle: (context) => context.tr('appName'),
      theme: theme,
      locale: locale,
      localizationsDelegates: AppLocalizations.localizationsDelegates,
      supportedLocales: AppLocalizations.supportedLocales,
      routerConfig: ref.watch(routerProvider),
    );
  }
}

/// OD-162 / OD-222: shown instead of the app when `API_BASE_URL` is empty
/// or not allowed (HTTP outside debug) or `DRIVER_TASKS_SOURCE` is not
/// valid. Calm and in the driver's words, in Arabic and English; nothing is
/// requested. The developer hint is left out of release builds.
class ConfigurationErrorPage extends ConsumerWidget {
  const ConfigurationErrorPage({super.key, this.release = kReleaseMode});
  final bool release;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final text = Theme.of(context).textTheme;
    return Scaffold(
      body: SafeArea(
        child: Column(
          children: [
            Align(
              alignment: AlignmentDirectional.centerEnd,
              child: LanguageButton(
                onPressed: ref.read(localeProvider.notifier).toggle,
              ),
            ),
            Expanded(
              child: Center(
                child: SingleChildScrollView(
                  padding: const EdgeInsets.all(24),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      const Icon(
                        Icons.settings_outlined,
                        size: 48,
                        color: FleetoraColors.mutedForeground,
                      ),
                      const SizedBox(height: 16),
                      Semantics(
                        header: true,
                        child: Text(
                          context.tr('configurationTitle'),
                          textAlign: TextAlign.center,
                          style: text.titleLarge,
                        ),
                      ),
                      const SizedBox(height: 8),
                      Text(
                        context.tr('configuration'),
                        textAlign: TextAlign.center,
                        style: text.bodyLarge,
                      ),
                      if (!release) ...[
                        const SizedBox(height: 16),
                        Text(
                          context.tr('configurationDeveloperHint'),
                          key: const Key('configuration.developerHint'),
                          textAlign: TextAlign.center,
                          style: text.bodySmall?.copyWith(
                            color: FleetoraColors.mutedForeground,
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
