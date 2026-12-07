# Changelog — fleetora_core

Every change to this package adds an entry here (see docs/product/SHARED_PACKAGE.md §4). Breaking changes include a migration note for each consumer.

## 0.2.0 — 2026-12-07

- **Breaking:** `exactMoney(amount, currency, locale)` is replaced by `formatMoney(amount, currency)` (OD-123). ILS shows "25 ₪" / "12.50 ₪"; other currencies show the ISO code ("5.250 JOD"); Latin digits in every locale; whole amounts drop the zero fraction. Unknown currencies and more decimals than the currency precision throw `FormatException`.
- **Breaking:** dates and times always show in Asia/Hebron from the bundled tz database (`timezone` dependency added), never the device zone (OD-124). The `toLocal` parameter is removed. Added `formatIsoDate` (calendar-only dates never shift) and `businessTimeZone`. `formatIsoDateTime` now requires an instant with `Z` or an offset.
- Removed the unused `intl` dependency.
- Migration note: no consumers yet. On adoption, replace `exactMoney(a, c, locale)` with `formatMoney(a, c)` and drop any `toLocal:` arguments.

## 0.1.0 — 2026-12-07

- Initial copy from `apps/merchant_app` (OD-122): API client with injected auth paths and single-flight refresh, token store, session base, API failure with optional `code` and `retryAfterSeconds`, app config, money/phone/date/tracking formatters (OD-21, OD-27, OD-28, OD-40), status enums and tones (mirrors `frontend/components/ui/status-map.ts`), OD-22 theme tokens, geo pin and pin picker, and the l10n generator.
- No consumers yet. Migration note: not applicable.
