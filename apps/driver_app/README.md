# Fleetora driver — Flutter

The Fleetora driver app (package `fleetora_driver`). It talks only to the Driver API v1 contract in [`docs/product/DRIVER_API_V1.md`](../../docs/product/DRIVER_API_V1.md) and uses the shared package [`packages/fleetora_core`](../../packages/fleetora_core) (see [`docs/product/SHARED_PACKAGE.md`](../../docs/product/SHARED_PACKAGE.md)).

**Status: skeleton.** Android is the first target. iOS is kept buildable but has not been validated. v1 is not for production use with COD parcels (OD-117).

## What it does today

- Sign in with mobile number and password (`POST /driver/auth/signin`). Phones are sent as typed. The server normalizes them; the app checks the same OD-28 format first.
- The session is kept in platform secure storage and restored on launch (`GET /driver/auth/me`).
- Token refresh uses the driver paths. It runs once for concurrent 401s, and only reads are replayed.
- Logout sends the refresh token (`POST /driver/auth/logout`). The session is always cleared locally, even when the server is unreachable.
- OD-61: a 401 that refresh cannot fix ends the session. A 403 from refresh (token mismatch: the driver signed in on another device, OD-119) also ends it. The sign-in screen then shows "Your session ended, please sign in again". Any other 403 never signs the driver out.
- 429: the sign-in screen shows the `Retry-After` seconds and blocks retrying until they pass.
- Machine error codes (DRIVER_API_V1 §5) map to Arabic and English messages. Server messages are never shown.
- Suspended drivers see a read-only banner. Offboarded drivers see only a "closed account" screen with sign-out. The identity is re-read when the app returns to the foreground.
- Activation stays on the web. The app only explains how to use the invitation link. There is no in-app activation in v1.
- The app shell uses the OD-22 navy/amber theme and the Inter (English) and Noto Sans Arabic (Arabic) fonts bundled in `fleetora_core` (OD-126); the app bundles no fonts of its own. It follows [DESIGN_SYSTEM_MOBILE.md](../../docs/product/DESIGN_SYSTEM_MOBILE.md). It supports Arabic (default, RTL) and English. Phones are shown per OD-40, always LTR. Money uses `formatMoney` (OD-123) and dates use the Asia/Hebron formatters (OD-124). Bottom navigation has two placeholder tabs: Tasks and Profile.

## Tasks data source

`GET /driver/tasks` is planned (PR-2) and does not exist yet. Screens read tasks through `TasksRepository` (`lib/features/tasks/data/`). Two implementations exist:

| `--dart-define=DRIVER_TASKS_SOURCE=` | Implementation | Allowed in |
| --- | --- | --- |
| `api` (default) | `ApiTasksRepository`: `GET /driver/tasks` | all builds |
| `mock` | `MockTasksRepository`: fictional tasks in the exact contract shape, marked "Sample data" on screen | debug and profile only; a release build with `mock` shows the configuration error |

Until PR-2 is merged, `api` mode shows an error in the Tasks tab. Use `mock` to build screens.

## Run

Requires Flutter stable 3.47.7 / Dart 3.13.5, the same as the merchant app. Dependencies are locked in `pubspec.lock`.

```powershell
Set-Location C:\Projects\Fleetora\apps\driver_app
$flutter = Join-Path $env:LOCALAPPDATA 'Fleetora\toolchains\flutter-sdk\bin\flutter.bat'
& $flutter pub get
& $flutter test --no-pub
& $flutter analyze --no-pub
# Android emulator against a local backend on port 3001:
& $flutter run -d emulator-5554 --dart-define=API_BASE_URL=http://10.0.2.2:3001 --dart-define=DRIVER_TASKS_SOURCE=mock
```

`API_BASE_URL` is required. Without it, or with `http://` in a release build, the app shows a configuration error instead of starting.

- **Android emulator:** `10.0.2.2` is the emulator's alias for the host computer. Cleartext HTTP is allowed only by the debug manifest (`android/app/src/debug/AndroidManifest.xml`). The main manifest refuses it, so profile and release builds need HTTPS.
- **Physical Android device:** `10.0.2.2` and `127.0.0.1` do not reach your computer. Use a development backend the phone can reach over HTTPS, or your computer's LAN address with a debug build (same Wi‑Fi, port 3001 open in the firewall). Do not expose a development backend to the internet.
- **iOS simulator** (macOS only, not validated): `http://127.0.0.1:3001` is subject to App Transport Security. Prefer a trusted HTTPS origin. Windows cannot build iOS.
- **Release:** an HTTPS `API_BASE_URL` is mandatory. Android release tasks fail closed unless `FLEETORA_ANDROID_KEY_PROPERTIES` names a private signing properties file (`storeFile`, `storePassword`, `keyAlias`, `keyPassword`) kept outside Git. There is no fallback to a debug key.

Never put credentials, tokens or passwords in dart-defines.

On this Windows host the Android SDK is at `%LOCALAPPDATA%\Fleetora\toolchains\android-sdk`. Set `ANDROID_HOME` and `ANDROID_SDK_ROOT` to it (see the merchant README for the QA emulator variables).

## Localized copy

Copy lives in `l10n/translations.json` (app-wide) and `lib/features/**/translations.json`. After editing, regenerate and commit the ARB and Dart output:

```powershell
node ..\..\packages\fleetora_core\tool\generate-localizations.cjs --app .
& $flutter gen-l10n
```

CI fails if the committed output is out of date.

## Layout

| Path | Contents |
| --- | --- |
| `lib/app/` | App widget, router, bottom-navigation shell, locale and generated localizations |
| `lib/core/session/` | Driver auth paths, client and session providers, `DriverIdentity` |
| `lib/core/errors/` | Machine code → message key mapping |
| `lib/features/auth/` | Sign-in and activation-explanation screens |
| `lib/features/tasks/` | `Task` model, repositories (API and mock) and the placeholder Tasks tab |
| `lib/features/profile/` | Placeholder Profile tab |
| `test/` | Unit and widget tests against a fake backend (`test/support/fakes.dart`) |

The backend stays authoritative for permissions, company ownership and every business rule. The app never sends a company id, and it never parses money to floating point.

## Not validated yet

The tests use a fake HTTP backend. Before distribution, these still need checking on real devices against a real backend: sign-in, secure storage, session restore after process death, token refresh, Arabic/English layout, and the iOS build. Task screens, delivery actions, location sharing and push notifications are not part of this skeleton.
