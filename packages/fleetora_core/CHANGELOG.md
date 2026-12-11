# Changelog — fleetora_core

Every change to this package adds an entry here (see docs/product/SHARED_PACKAGE.md §4). Breaking changes include a migration note for each consumer.

## 0.9.0 — 2026-12-11

Driver app release readiness (OD-228, DRIVER_BACKLOG 21 and 22).

- `showConfirmDialog` takes an optional `consequenceSemanticsLabel`: screen readers read it instead of the shown `consequence`, for text that reads badly as shown (an amount with a currency sign or code). The consequence text now has the key `confirmDialog.consequence`. Without the parameter the dialog is unchanged.
- Bundled fonts: only the two weights the type scale uses since 0.7.0 ship, Regular 400 and SemiBold 600, for Inter and Noto Sans Arabic. The Medium 500 and Bold 700 files (about 1.35 MB) are removed. Text asking for 500 or 700 is drawn with the nearest shipped weight; the package's own styles never ask for them.
- Migration note: the dialog change is additive. Font removal: a consumer that sets `FontWeight.w500` or `w700` on a Fleetora font now gets 400 or 600; the driver app sets neither. Driver app: picks up 0.9.0 by path and passes the spoken amount in its COD dialog. Merchant app: not a consumer, unaffected.

## 0.8.0 — 2026-12-11

Driver app v1.1 (server search, OD-176).

- `ApiClient.request` takes an optional `cancelToken` (Dio `CancelToken`), also used for the one replay after a token refresh. A cancelled request fails with `ApiFailure(FailureKind.network)`, like any request that did not complete; the caller that cancelled it ignores the result.
- Migration note: additive and backward compatible; calls without the parameter behave exactly as before. Driver app: picks up 0.8.0 by path and cancels a superseded task search. Merchant app: not a consumer.

## 0.7.0 — 2026-12-10

Driver app redesign (OD-166, DESIGN_SYSTEM_MOBILE.md).

- Typography: two weights only, regular 400 and semibold 600. Labels (`label*`) move from 500 to 600 and `display*`/`headline*` from 700 to 600. Sizes and line heights are unchanged.
- `FleetoraRadius`: `control` 8 (`--radius`) and `card` 12 (`rounded-xl`). The card theme uses `FleetoraRadius.card` (was 10).
- `StatusBadge` takes an optional `icon`: a 14dp outlined icon in the tone color replaces the dot. The label is semibold and stays on one line (ellipsis).
- `FleetoraButtonVariant.navy` (filled navy, white text) and `FleetoraButtonVariant.dangerOutline` (danger text and border on the surface).
- `ActionSpec.variant`: an action can choose its button variant; without it the bar keeps primary and secondary.
- Migration note: additive except the visual changes above (weights, card radius), which every consumer picks up. Driver app: picks up 0.7.0 by path. Merchant app: not a consumer, unaffected.

## 0.6.0 — 2026-12-10

- `showConfirmDialog` ignores a second confirm tap in the same frame and every tap while the confirm is pending, so `onConfirm` runs once (OD-161). Before, two taps before the rebuild could run it twice.
- `ConnectionBanner` takes an optional `onRetry` and `ConnectionBannerLabels.retry`. With both, an offline banner shows a 48dp Retry text button under its message, at the end. Without them it renders exactly as before.
- Migration note: additive and backward compatible. Driver app: picks up 0.6.0 by path, wires the banner with Retry in its shell and drops its local double-tap guard. Merchant app: not a consumer.

## 0.5.0 — 2026-12-08

- Added `PinPreview`, a read-only MapLibre map with one pin for record screens (DESIGN_SYSTEM_MOBILE.md §8.2). It centers on the pin at zoom 15 with gestures off. Without a pin it falls back to the OD-23 framing (Palestine, about 31.9N / 35.2E). `PinPreview.optionsFor` exposes the map options for tests.
- Added `PinMarker`, the outlined pin now shared by the picker and the preview. The picker's fallback center reuses `PinPreview.defaultCenter`; its behavior is unchanged.
- Migration note: additive. Driver app: picks up 0.5.0 by path and uses `PinPreview` on Task details. Merchant app: not a consumer.

## 0.4.0 — 2026-12-07

- Added `ActionBar`, `ActionSpec` and `ConfirmationSpec` for record screens (DESIGN_SYSTEM_MOBILE.md §8.2). The bar shows one amber primary action and an optional secondary.
  - A primary with `disabledReason` keeps its place and variant but is disabled. The reason shows under it and is announced as the button's hint (OD-132).
  - An action with `confirmation` asks through `showConfirmDialog`, and the dialog runs it (OD-133). A disabled action never opens its dialog.
  - While any action runs, both buttons are disabled.
- The pin picker marker uses `Icons.location_on_outlined` (OD-130); a test now checks that the package uses outlined icons only.
- Migration note: additive. The driver app picks up 0.4.0 by path with no code change. Not a consumer: merchant app.

## 0.3.0 — 2026-12-07

Mobile design layer (OD-125..OD-131, [DESIGN_SYSTEM_MOBILE.md](../../docs/product/DESIGN_SYSTEM_MOBILE.md)).

- **Breaking:** `FleetoraTheme.light({String fontFamily})` is now `FleetoraTheme.light({String languageCode = 'en'})`. The package bundles Inter and Noto Sans Arabic (static TTFs, weights 400/500/600/700, SIL OFL 1.1 with license files and SHA-256 in `assets/fonts/`). Arabic uses Noto Sans Arabic with Inter as fallback; other languages use Inter with Noto Sans Arabic as fallback (OD-126).
- **Breaking (visual):** the text theme uses only 12/14/16/18/20/24 with weights 400–700. Latin line height is 1.4; Arabic is 1.5 for headings and labels and 1.75 for paragraphs. Letter spacing is 0. Card radius is 10 (was 12). Every themed button and icon button has a 48dp minimum and a 2px #3273B5 focus border. `ElevatedButton` is the flat default secondary (#F5F7FA, no border), `OutlinedButton` the outline and `TextButton` the ghost variant. The navigation indicator is amber with a navy icon (OD-127).
- Added `FleetoraTypography`, `FleetoraMotion` (180ms, zero under reduced motion), `contrastRatio`, `FleetoraButton` (primary, secondary, outline, ghost, danger; pending state), `StatusBadge` (text plus dot, OD-128), `LoadingState`, `EmptyState`, `ErrorState`, `StateAction`, `showConfirmDialog`, `showToast` and `ConnectionBanner` (OD-129). All copy is injected by the app.
- Migration note:
  - driver app: updated in the same PR. Pass `languageCode: locale.languageCode`, and remove the app's own `NotoSansArabic` font declaration and asset.
  - merchant app: not a consumer yet. On adoption, do the same, and replace `exactMoney` and `financialDate` as listed in SHARED_PACKAGE.md §6.

## 0.2.0 — 2026-12-07

- **Breaking:** `exactMoney(amount, currency, locale)` is replaced by `formatMoney(amount, currency)` (OD-123). ILS shows "25 ₪" / "12.50 ₪"; other currencies show the ISO code ("5.250 JOD"); Latin digits in every locale; whole amounts drop the zero fraction. Unknown currencies and more decimals than the currency precision throw `FormatException`.
- **Breaking:** dates and times always show in Asia/Hebron from the bundled tz database (`timezone` dependency added), never the device zone (OD-124). The `toLocal` parameter is removed. Added `formatIsoDate` (calendar-only dates never shift) and `businessTimeZone`. `formatIsoDateTime` now requires an instant with `Z` or an offset.
- Removed the unused `intl` dependency.
- Migration note: no consumers yet. On adoption, replace `exactMoney(a, c, locale)` with `formatMoney(a, c)` and drop any `toLocal:` arguments.

## 0.1.0 — 2026-12-07

- Initial copy from `apps/merchant_app` (OD-122): API client with injected auth paths and single-flight refresh, token store, session base, API failure with optional `code` and `retryAfterSeconds`, app config, money/phone/date/tracking formatters (OD-21, OD-27, OD-28, OD-40), status enums and tones (mirrors `frontend/components/ui/status-map.ts`), OD-22 theme tokens, geo pin and pin picker, and the l10n generator.
- No consumers yet. Migration note: not applicable.
