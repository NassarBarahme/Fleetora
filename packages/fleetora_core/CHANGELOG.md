# Changelog — fleetora_core

Every change to this package adds an entry here (see docs/product/SHARED_PACKAGE.md §4). Breaking changes include a migration note for each consumer.

## 0.1.0 — 2026-12-07

- Initial copy from `apps/merchant_app` (OD-122): API client with injected auth paths and single-flight refresh, token store, session base, API failure with optional `code` and `retryAfterSeconds`, app config, money/phone/date/tracking formatters (OD-21, OD-27, OD-28, OD-40), status enums and tones (mirrors `frontend/components/ui/status-map.ts`), OD-22 theme tokens, geo pin and pin picker, and the l10n generator.
- No consumers yet. Migration note: not applicable.
