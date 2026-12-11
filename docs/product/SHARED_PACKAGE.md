# Fleetora shared Dart package — `packages/fleetora_core`

- **Status:** created 2026-12-07 as PR-0 of the driver work (OD-122). It started as a **copy**. Nothing has been moved out of `apps/merchant_app`. The driver app consumes the package (§7); the merchant app does not yet. Version 0.3.0 adds the mobile design layer (OD-125..OD-131, [DESIGN_SYSTEM_MOBILE.md](DESIGN_SYSTEM_MOBILE.md)). Current version: 0.9.0 (OD-228, driver app release readiness: optional `consequenceSemanticsLabel` on `showConfirmDialog`; only the Regular 400 and SemiBold 600 font files ship). 0.8.0 (OD-176, driver app v1.1: optional `cancelToken` on `ApiClient.request`; Hebron date helpers `businessDateOf` and `addCalendarDays`). 0.7.0 (OD-166, driver app redesign: two font weights, 12dp cards, icon badges, the navy and danger-outline button variants). 0.6.0 (OD-161): confirm runs once; optional banner Retry.
- **Audience:** the Flutter app owners (merchant app, driver app) and anyone changing shared client behavior.
- **Package changelog:** [packages/fleetora_core/CHANGELOG.md](../../packages/fleetora_core/CHANGELOG.md).

## 1. Purpose and what belongs in the package

The package holds client infrastructure that the Fleetora Flutter apps share, so that every app shows the same theme, formats and session behavior and uses the same API contract.

An item belongs in `packages/fleetora_core` only when **all** of these hold:

1. Two or more apps use it, or will use it in their approved scope.
2. It contains no app-specific business logic. Apps keep their roles, permissions, workflows, models and endpoint lists.
3. It is not a screen. Generic widgets (for example the pin picker) are allowed when their copy and configuration are injected.

**What stays in an app:** feature screens and routes, the app's API facade (for example `merchant_api.dart`), wire models (merchant `Parcel`, driver `Task`), permissions and role checks, localized copy (`translations.json`, ARB files), the app's auth paths and identity call, providers that wire the package together, and app assets such as fonts.

The backend remains authoritative for business rules, permissions and company ownership. Nothing in the package decides what a user may do. Status tones are presentation only.

## 2. Shared items

`lib/fleetora_core.dart` is the only public entry point. Everything else is under `lib/src/`.

| Name | Path (`packages/fleetora_core/`) | Purpose | Owner | Source it mirrors | Status |
| --- | --- | --- | --- | --- | --- |
| `ApiClient`, `SessionEndReason`, `objectJson` | `lib/src/networking/api_client.dart` | Envelope parsing, bearer tokens, single-flight refresh, safe GET replay only, stale-session response rejection, OD-61 session end; an optional `cancelToken` stops a superseded request (0.8.0, OD-176) | Both app owners | `apps/merchant_app/lib/core/networking/api_client.dart`; OD-61, OD-119; [DRIVER_API_V1.md](DRIVER_API_V1.md) §1–2 | copy |
| `AuthPaths`, `CredentialKind` | `lib/src/networking/auth_paths.dart` | Each app injects its sign-in, refresh and logout paths and which token logout presents. No path is hard-coded. | Both app owners | Merchant `/auth/*`; driver `/driver/auth/*` (DRIVER_API_V1 §3.1) | copy |
| `Tokens` | `lib/src/networking/tokens.dart` | Strict access/refresh token pair | Both app owners | Merchant `Tokens` in `models.dart` (hand-written; no code generation) | copy |
| `TokenStore`, `DeviceTokenStore` | `lib/src/authentication/token_store.dart` | Secure storage per API origin; memory only on the web; corrupted entries are deleted | Both app owners | `apps/merchant_app/lib/core/authentication/token_store.dart` | copy |
| `SessionControllerBase<T>` | `lib/src/authentication/session_controller.dart` | Riverpod session lifecycle: restore, sign in, identity reload after refresh, logout, end of session. The app supplies its client and identity call. | Both app owners | `SessionController` in `apps/merchant_app/lib/core/authentication/session.dart`; OD-61 | copy |
| `ApiFailure`, `FailureKind` | `lib/src/errors/api_failure.dart` | Safe failure type with optional machine `code` and `retryAfterSeconds`. Server messages are never kept. | Both app owners | `apps/merchant_app/lib/core/errors/api_failure.dart`; OD-90 envelope | copy |
| `AppConfig` | `lib/src/config/app_config.dart` | `API_BASE_URL` / `MAP_STYLE_URL` dart-defines; HTTPS-only in release | Both app owners | `apps/merchant_app/lib/core/config/app_config.dart` | copy |
| `formatMoney`, `currencyPrecision` | `lib/src/formatting/money.dart` | "25 ₪" / "12.50 ₪" for ILS, "5.250 JOD" for other currencies. Formats the server's decimal string only: no floating point, no arithmetic. Render LTR. | Both app owners | OD-123; merchant `exactMoney` in `value_format.dart` (superseded) | copy |
| `normalizeMobilePhone`, `formatPhoneDisplay` | `lib/src/formatting/phone.dart` | OD-28 input normalization; OD-40 national grouped display (render LTR) | Both app owners | Merchant `mobile_phone.dart`; `frontend/lib/phone.ts`; OD-28, OD-40 | copy |
| `businessTimeZone`, `businessDateOf`, `addCalendarDays`, `formatDate`, `formatTime`, `formatDateTime`, `formatIsoDateTime`, `formatIsoDate`, `formatClock` | `lib/src/formatting/date_time.dart` | Always Asia/Hebron from the bundled tz database (`timezone` package): dd/MM/yyyy with Latin digits, 12-hour AM/PM or ص/م. Calendar-only dates never shift. `businessDateOf` gives the Hebron calendar date of an instant as `yyyy-MM-dd` and `addCalendarDays` moves such a date by whole days (0.8.0, OD-176). | Both app owners | `frontend/lib/date-time.ts`; OD-21, OD-29, OD-124 | copy |
| `trackingNumberText` | `lib/src/formatting/tracking_number.dart` | 3–3–4 tracking-number display | Both app owners | Merchant `value_format.dart`; OD-27 | copy |
| `StatusTone`, `statusTones`, `statusTone`, `ShipmentStatus`, `ShipmentPriority` | `lib/src/status/status.dart` | Status and priority values with presentation tones; unknown values are neutral | Both app owners | `frontend/components/ui/status-map.ts` (tone source of truth); DRIVER_API_V1 §7; DESIGN_SYSTEM.md status table | copy |
| `FleetoraColors`, `ToneColors`, `FleetoraTheme` | `lib/src/theme/` | OD-22 navy/amber tokens, tone colors and Material theme; `FleetoraTheme.light(languageCode:)` applies the mobile rules (`FleetoraRadius`: controls 8, cards 12 since 0.7.0; 48dp targets, 2px focus ring, button variants) | Both app owners | [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) token table; OD-22; OD-127 | copy |
| `FleetoraTypography`, `FleetoraMotion`, bundled fonts | `lib/src/theme/fleetora_typography.dart`, `assets/fonts/` | Inter and Noto Sans Arabic (OFL, licenses and SHA-256 in `assets/fonts/`), the 12–24 type scale with two weights only, regular 400 and semibold 600 (0.7.0, OD-166), and only those two font files per family (0.9.0, OD-228), Arabic line heights; 180ms motion, none under reduced motion | Both app owners | OD-126, OD-130; [DESIGN_SYSTEM_MOBILE.md](DESIGN_SYSTEM_MOBILE.md) §2–3 | new |
| `contrastRatio` | `lib/src/theme/contrast.dart` | WCAG contrast of two colors; the token pairs are checked in tests | Both app owners | DESIGN_SYSTEM.md, Accessibility | new |
| `FleetoraButton`, `StatusBadge`, `LoadingState`, `EmptyState`, `ErrorState`, `StateAction`, `showConfirmDialog`, `showToast`, `ConnectionBanner` | `lib/src/widgets/` | Mobile versions of the web Button, StatusBadge and state components; all copy is injected. `showConfirmDialog` runs `onConfirm` once, also for two taps in one frame; `ConnectionBanner` takes an optional `onRetry` with `labels.retry` (0.6.0, OD-161). `StatusBadge` takes an optional 14dp `icon` that replaces the dot; `FleetoraButtonVariant.navy` and `FleetoraButtonVariant.dangerOutline` (0.7.0, OD-166) | Both app owners | OD-127..OD-129; [DESIGN_SYSTEM_MOBILE.md](DESIGN_SYSTEM_MOBILE.md) §4–6 | new |
| `ActionBar`, `ActionSpec`, `ConfirmationSpec` | `lib/src/widgets/action_bar.dart` | Record-screen bottom bar: one amber primary and an optional secondary; a disabled primary keeps its place with a one-line reason announced as its hint; confirmed actions run inside `showConfirmDialog`; both buttons lock while an action runs. `ActionSpec.variant` lets an action choose its button variant (0.7.0, OD-166). Copy and enablement come from the app | Both app owners | OD-132, OD-133; [DESIGN_SYSTEM_MOBILE.md](DESIGN_SYSTEM_MOBILE.md) §8.2 | new |
| `PinPreview`, `PinMarker` | `lib/src/location/pin_preview.dart` | Read-only MapLibre map with one pin (gestures off, zoom 15); without a pin, the OD-23 Palestine framing. `PinMarker` is the outlined pin shared with the picker | Both app owners | OD-23, OD-130; [DESIGN_SYSTEM_MOBILE.md](DESIGN_SYSTEM_MOBILE.md) §8.2 | new |
| `GeoPin` | `lib/src/location/geo_pin.dart` | Validated coordinates | Both app owners | `apps/merchant_app/lib/core/location/geo_pin.dart` | copy |
| `PinField`, `PinPickerLabels`, `pickLocation` | `lib/src/location/pin_picker.dart` | Map pin picker with explicit confirmation. Labels and the map style URL are injected. | Both app owners | `apps/merchant_app/lib/core/location/pin_picker.dart`; OD-23 for map framing | copy |
| l10n generator | `tool/generate-localizations.cjs` | Builds an app's `lib/l10n/app_{en,ar}.arb` from its `l10n/translations.json` and `lib/features/**/translations.json`. The copy stays in the app. | Both app owners | `apps/merchant_app/tool/generate-localizations.cjs` | copy |

"copy" means the package holds a copy and the source app still uses its own version. "adopted" means the source app imports the package and has deleted its own copy. "new" means the item was written in the package and no app holds a copy.

### Differences from the merchant copies

These changes generalize the merchant code. They do not change merchant behavior, because the merchant app does not use the package yet.

- `ApiClient` takes `AuthPaths`. `signIn` accepts a credentials map (email or phone), returns the response `data` and leaves trimming to the app. Logout sends the token named by `logoutCredential` and always clears locally. A 403 from the refresh call ends the session (DRIVER_API_V1 §2, token mismatch). A 429 maps to `FailureKind.rateLimited`. `onExpired` became `onSessionEnded(SessionEndReason)`, which is called after storage is cleared.
- `SessionControllerBase` only ends a session on 401 by default (OD-61). The merchant controller also signs out on a 403 from `/merchant/me`. If the merchant app needs that when it adopts the package, it overrides `endsSession`. A restore whose refresh returns 401 lands signed out instead of in an error state.
- Money and dates follow the owner decisions in §6 (OD-123, OD-124), not the merchant copies.
- The l10n generator takes `--app <dir>`, holds no copy of its own, and rejects duplicate keys, invalid keys and missing locales.

## 3. Consuming the package and adding an item

Add a path dependency in the app's `pubspec.yaml`, then import the barrel only:

```yaml
dependencies:
  fleetora_core:
    path: ../../packages/fleetora_core
```

```dart
import 'package:fleetora_core/fleetora_core.dart';

final config = AppConfig(AppConfig.configuredUrl);
final client = ApiClient(
  config,
  DeviceTokenStore(config.apiBaseUrl),
  authPaths: const AuthPaths(
    signIn: '/driver/auth/signin',
    refresh: '/driver/auth/refresh',
    logout: '/driver/auth/logout',
    logoutCredential: CredentialKind.refresh,
  ),
);
```

The package bundles the Inter and Noto Sans Arabic fonts that `FleetoraTheme.light(languageCode:)` selects (OD-126); apps declare no fonts. Localized copy is generated per app with `node packages/fleetora_core/tool/generate-localizations.cjs --app apps/<app>`, followed by `flutter gen-l10n` in the app. The generator writes ICU-escaped text (an apostrophe becomes `''`), so the app's `l10n.yaml` needs `use-escaping: true`; without it the app shows the doubled apostrophe (fixed in the driver app on 2026-12-09).

**To add an item:**

1. Check it against the rule in §1.
2. Write the tests first under `packages/fleetora_core/test/`.
3. Put the code under `lib/src/` and export only its public names from `lib/fleetora_core.dart`.
4. Add a row to the table in §2 and a `CHANGELOG.md` entry.
5. Run `flutter analyze` and `flutter test` in the package.

## 4. Change rules

- Any change under `packages/fleetora_core/` needs a pull request reviewed by **both** app owners (merchant app and driver app).
- Every change adds an entry to `packages/fleetora_core/CHANGELOG.md`.
- No breaking change without a migration note in that entry: what changed, and the exact edit each consumer must make. The consumers in §7 are updated in the same PR or in a linked follow-up PR.
- Tests are required for every change. `flutter analyze` must be clean and `flutter test` must pass. CI runs both in the `Flutter core package` job.
- The package never adds business rules. A change that would need one goes to `DECISIONS.md` first.

## 5. Backend contracts the package assumes

| Contract | What the package relies on | Source |
| --- | --- | --- |
| Success envelope | `{ success: true, data, timestamp }`. Anything else on a 2xx is `invalidResponse`. | [DRIVER_API_V1.md §1](DRIVER_API_V1.md#1-conventions) |
| Error envelope | `{ success: false, data: null, message, code?, details?, retryAfterSeconds?, timestamp }`. Only `code` (upper-case machine code) and `retryAfterSeconds` are read. `message` is never shown or kept. | DRIVER_API_V1 §1, §5; OD-90 |
| 429 | `retryAfterSeconds` (1..86400) in the body, or the `Retry-After` header | DRIVER_API_V1 §1 |
| Session end | 401 → one single-flight refresh → if refresh is refused (401, or 403 token mismatch) the session ends. A 403 on any other call never ends it. | OD-61, OD-119; DRIVER_API_V1 §2 |
| Auth paths | Merchant: `/auth/signin`, `/auth/refresh`, `/auth/logout` (logout with the access token). Driver: `/driver/auth/signin`, `/driver/auth/refresh`, `/driver/auth/logout` (logout with the refresh token). Refresh always presents the refresh token. | DRIVER_API_V1 §3.1; `backend/src/modules/auth/auth.controller.ts` |
| Token lifetimes | Driver: access 10 minutes, refresh 7 days. Refresh rotates both, and the new pair is always stored. | DRIVER_API_V1 §1 |
| Pagination | `page`, `pageSize` query; `{ items, total, page, pageSize }`. Parsed by each app's models. | DRIVER_API_V1 §1 |
| Revision / idempotency | Writes send the record's `revision`; 409 `REVISION_CONFLICT` means reload. The client never replays a POST. Driver COD delivery sends an `idempotencyKey` from the app (OD-160); merchant writes that send `idempotencyKey` keep doing so in the app. | DRIVER_API_V1 §1 |
| Money | Decimal strings plus a `currency` field (`ILS`/`USD`/`EUR` 2 decimals, `JOD` 3). Never parsed to floating point. More decimals than the precision, or another currency, is rejected. | DRIVER_API_V1 §1, §7; OD-123 |
| Dates | ISO-8601 instants with `Z` or an offset; `yyyy-MM-dd` for calendar-only dates | DRIVER_API_V1 §1; OD-21, OD-124 |

## 6. Decided, and divergences to resolve later

### Decided (owner, 2026-12-07)

| Topic | Decision | Package |
| --- | --- | --- |
| Money display (OD-123) | ILS: amount then "₪" ("25 ₪", "12.50 ₪"). Other currencies: amount then ISO code ("5.250 JOD"). Latin digits in every locale; whole amounts have no zero fraction, otherwise the fraction is shown to the currency precision. Server decimal strings only, no client-side money math. | `formatMoney` |
| Dates and times (OD-124) | Always Asia/Hebron from a bundled tz database, never the phone time zone; dd/MM/yyyy Latin digits; 12-hour AM/PM or ص/م (OD-21). | `formatDate`, `formatTime`, `formatDateTime`, `formatIsoDateTime`, `formatIsoDate` |

### Divergences in `apps/merchant_app` to remove on adoption

| Merchant app today | Resolution on adoption |
| --- | --- |
| Teal theme (`lib/app/theme/app_theme.dart`), superseded by OD-22 | Use `FleetoraTheme`. |
| Its own copy of every item in §2 | Delete each copy once the app imports the package, then mark the row "adopted". |
| `exactMoney`: currency code after the amount for every currency (including "ILS"), Arabic-Indic digits in Arabic, zero fractions kept as sent ("25.00 ILS") | Use `formatMoney` (OD-123). |
| `financialDate`: `yMMMd` + `jm` in the phone's time zone | Use `formatDateTime` (Asia/Hebron, OD-21, OD-124). |
| The session signs out on a 403 from `/merchant/me`; the package default (OD-61) does not | Merchant owner decides: keep it (override `endsSession`) or align with OD-61. |

## 7. Consumers

| App | Path | Status |
| --- | --- | --- |
| Merchant app | `apps/merchant_app` | Not adopted yet. It still uses its own copies and switches in its own PR (OD-122). |
| Driver app | `apps/driver_app` | Consumer (the first), since the driver-app skeleton (2026-12-07). Imports the barrel by path and keeps no copies of §2 items. It supplies its own auth paths (`/driver/auth/*`, logout with the refresh token), `/driver/auth/me` identity, copy and fonts. It passes its own `Dio` to `ApiClient` with an interceptor for its timeouts, reachability and GET-only retries (OD-161); the package's client behavior is unchanged. CI runs its analyze and tests and checks its generated copy and lockfile (core 0.9.0) in the `flutter-core` job, and again with a dev debug APK build in the `driver-app` job (OD-226). |
