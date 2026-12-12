# Fleetora Driver API v1 — contract

- **Status:** owner-approved 2026-12-07 (OD-115..OD-122). Audience: the Flutter driver app team.
- **Availability:** sections marked **Available (PR-n)** are implemented: PR-1 merged to `main` (PR #75, `feature/driver-api-auth`), PR-2 merged to `main` (PR #79, `feature/driver-api-reads`), PR-3 merged to `main` (PR #81, `feature/driver-api-actions`), PR-4 on `feature/driver-api-location` (available on `main` once merged). Sections marked **Planned (PR-n)** are the approved contract and are not implemented yet. Build against them; field names will not change without a new decision.
- **Scope of v1:** sign-in, session, the driver's assigned delivery tasks, start-delivery / delivered / failed, logout, and location sharing. **Not in v1:** COD collection (except the cash collection on delivery behind `DRIVER_COD_DELIVERY_ENABLED`, §3.3, OD-147), custody handover screens, POD upload, push notifications, offline queue, route history (OD-117, OD-121).
- **v1 is not for production use with COD parcels (OD-117).**
- **v1.1 (§9, OD-169..OD-173):** history, server search, day summary and app configuration, all additive.

## 1. Conventions

| Item | Rule |
| --- | --- |
| Base URL | No prefix and no version segment, e.g. `https://api.example/driver/auth/signin`. Local: `http://10.0.2.2:3001` (Android emulator), `http://127.0.0.1:3001` (iOS simulator). Release builds require HTTPS. |
| Auth header | `Authorization: Bearer <token>`. Access token for normal calls; refresh token only for `/driver/auth/refresh` and `/driver/auth/logout`. |
| Tokens | JWT. Access token 10 minutes, refresh token 7 days. Refresh rotates both tokens; always store the new pair. |
| Session | One active session per driver (OD-119). A sign-in on another device replaces this device's session. |
| Success envelope | `{ "success": true, "data": <payload>, "timestamp": "<ISO-8601>" }` |
| Error envelope | `{ "success": false, "data": null, "message": string \| string[], "code"?: string, "details"?: object, "retryAfterSeconds"?: integer, "timestamp": "<ISO-8601>" }`. `code` is present only where listed in §5; clients must tolerate its absence. Validation errors (400) carry `message` as a list of strings. |
| 429 | Body `retryAfterSeconds` (1..86400) and HTTP header `Retry-After` with the same value. |
| Phones | Sent as typed; the server normalizes Palestinian `059/056` and Israeli `05x` mobiles to E.164 (`+9705[69]xxxxxxx`, `+9725xxxxxxxx`). |
| Money | Decimal strings with the company currency's precision (`ILS`, `USD`, `EUR` 2 decimals, `JOD` 3), plus a `currency` field. Never parse into floating point for arithmetic. |
| Dates | ISO-8601 UTC on the wire. Display rules: OD-21 (dd/MM/yyyy, Latin digits). |
| Concurrency | Every parcel write sends the parcel's current `revision`. A stale revision returns 409 `REVISION_CONFLICT`: reload and let the driver retry. |
| Retries | No idempotency keys in v1. Never auto-replay a POST. If a write's outcome is unknown (timeout), reload the parcel and compare `status`/`revision` before offering a retry. |
| Pagination | Query `page` (≥1, default 1) and `pageSize` (1..100, default 25). Response `{ items, total, page, pageSize }`. |
| Tenant | The company always comes from the signed token. Never send a company id. |

## 2. Session handling (OD-61, OD-119)

| Response | Meaning | App behavior |
| --- | --- | --- |
| 401 on any call | Access token expired or session ended | Call refresh once (single-flight). If refresh returns 401, the session has ended: clear tokens, go to login, show "انتهت الجلسة، سجّل الدخول مرة ثانية" / "Your session ended, please sign in again". |
| 403 on refresh, message `Access Denied: Token mismatch` | This device's session was replaced by a newer sign-in (OD-119) | Clear tokens and go to login. |
| 403 with `DRIVER_ENDPOINT_ONLY` / `DRIVER_REQUIRED` | Wrong token kind for the route | Programming error; do not sign out on other 403s. |

Logout ends the access token immediately as well as the refresh token.

## 3. Endpoints

### 3.1 Auth — Available (PR-1 and earlier)

| Method | Path | Auth | Request body | 200 `data` | Errors |
| --- | --- | --- | --- | --- | --- |
| POST | `/driver/auth/signin` | none | `{ phone: string (≤16 after normalization), password: string }` | `{ accessToken, refreshToken, user: { id, role: "DRIVER", workerId, orgId } }` | 400 invalid phone (no code); 401 `INVALID_CREDENTIALS`; 429 `RATE_LIMITED` |
| POST | `/driver/auth/refresh` | refresh token | none | `{ accessToken, refreshToken, user: { id, role: "DRIVER", workerId, orgId, name, email: "" } }` | 401 session ended; 403 token mismatch (replaced session) |
| POST | `/driver/auth/logout` | refresh token | none | `{ loggedOut: true }` | 401 when the refresh token is invalid or expired (the session is already over; clear tokens locally) |
| GET | `/driver/auth/me` | access token | — | `{ id, role: "DRIVER", workerId, companyId, phone, name, suspended: boolean, offboarded: boolean }` | 401; 403 `DRIVER_REQUIRED` |
| POST | `/driver/invitations/accept` | none | `{ token: 64 lowercase hex, password: string (≥6, at least one uppercase letter) }` | `{ accepted: true }` | 400 `Invalid or expired invitation` / `Driver invitation expired` / `Driver invitation already used or revoked`; 409 phone already linked; 429 `RATE_LIMITED` |

- `user` fields common to sign-in and refresh: `id`, `role`, `workerId`, `orgId`. Refresh also returns `name` and `email` (always `""` for drivers). Read only the common fields.
- Logout ends only the presented session: logging out with an older device's refresh token does not end a newer session. The response is the same either way.
- Activation today: the company sends a link `<web origin>/driver/activate#token=<64 hex>` (valid 48 hours). The web page calls `/driver/invitations/accept`. A mobile deep link is not part of v1.
- Sign-in throttling (per instance, 15-minute window): 10 attempts per phone and source, 20 per phone, 100 per source address.

### 3.2 Tasks and parcels — Available (PR-2)

| Method | Path | Query / body | 200 `data` | Errors |
| --- | --- | --- | --- | --- |
| GET | `/driver/tasks` | `status?` = `ASSIGNED` \| `OUT_FOR_DELIVERY` \| `FAILED_DELIVERY`; `page`, `pageSize` | `{ items: Task[], total, page, pageSize }` | 401; 403 `DRIVER_OFFBOARDED` |
| GET | `/driver/parcels/:id` | — | `ParcelDetail` | 401; 403 `DRIVER_OFFBOARDED`; 404 `PARCEL_NOT_FOUND` (also when the parcel is not assigned to this driver) |

**Order of `/driver/tasks` (OD-136):** server-side and deterministic. Priority first (`URGENT`, then `HIGH`, then `NORMAL`), then `createdAt` oldest first, then `id`. The `status` filter keeps the same order. Pages of an unchanged list are exact: no task repeats or is skipped. If tasks are assigned, changed or closed between two page requests, later pages may repeat or skip a task; reload from page 1 after a change. Clients must not re-sort.

`Task`:

| Field | Type | Notes |
| --- | --- | --- |
| `parcelId` | uuid | |
| `kind` | `"DELIVERY"` | Only kind in v1; Phase 5 may add kinds (OD-115). |
| `trackingNumber` | string \| null | |
| `status` | `ASSIGNED` \| `OUT_FOR_DELIVERY` \| `FAILED_DELIVERY` | |
| `priority` | `NORMAL` \| `HIGH` \| `URGENT` | |
| `recipientName`, `recipientPhone`, `secondaryPhone` | string \| null | Phones in E.164; display per OD-40. |
| `destination` | string | Composed display address. |
| `destinationLocality`, `destinationArea`, `destinationLandmark` | string \| null | OD-36 structured parts. |
| `latitude`, `longitude` | number \| null | Exact pin when set. |
| `amountToCollect` | decimal string | `collectionTotal()`; `"0.00"` when nothing to collect. |
| `currency` | `ILS` \| `USD` \| `EUR` \| `JOD` | |
| `attemptCount` | integer | |
| `scheduledAt` | ISO \| null | |
| `revision` | integer | Send back on writes. |

`ParcelDetail` = `Task` plus `pieces`, `weight`, `description`, `instructions`, `customerNotes`, `merchantName`, and `attempts: [{ outcome: "FAILED" \| "DELIVERED", reason, note, createdAt }]`. Merchant pricing, fees, ledger and other drivers are never included.

### 3.3 Delivery actions — Available (PR-3)

| Method | Path | Body | 200 `data` | Errors |
| --- | --- | --- | --- | --- |
| POST | `/driver/parcels/:id/start-delivery` | `{ revision }` | `ParcelDetail` | 403 `DRIVER_SUSPENDED` / `DRIVER_OFFBOARDED`; 404 `PARCEL_NOT_FOUND`; 409 `REVISION_CONFLICT` / `INVALID_TRANSITION` |
| POST | `/driver/parcels/:id/delivered` | `{ revision, note?: string ≤1000, amount?: decimal string, currency?: ILS\|USD\|EUR\|JOD, idempotencyKey?: [A-Za-z0-9_-]{16,100} }` | `ParcelDetail` | as above + 409 `COD_REQUIRED` when `amountToCollect` > 0 and COD delivery is off or `amount`, `currency` or `idempotencyKey` is missing (OD-117, OD-147); see COD delivery below |
| POST | `/driver/parcels/:id/failed` | `{ revision, reason: FailureReason, note?: string ≤1000 }` | `ParcelDetail` | as above + 400 when `reason` is unknown or `OTHER` has no note |

**COD delivery (OD-04, OD-144..OD-149), behind `DRIVER_COD_DELIVERY_ENABLED` (default false; OD-147).** With the flag on and `amountToCollect` > 0, `amount`, `currency` and `idempotencyKey` are all required (any missing: 409 `COD_REQUIRED`, so v1 apps keep working). The method is always CASH (OD-145). `amount` must equal `amountToCollect` exactly (`"5.25"` and `"5.250"` are the same JOD amount; more decimals than the currency has is 400); otherwise 409 `AMOUNT_MISMATCH` with `details: { amountToCollect, currency }`. `currency` must be the parcel's and the company's (OD-02), else 400. The merchant must be ACTIVE (OD-13), else 409. A parcel that already has a collection: 409 `COLLECTION_EXISTS`. With nothing to collect, sending `amount` is 400. Checks run in this order under the company lock: active driver, idempotency key, parcel of this driver (404), `revision`, `OUT_FOR_DELIVERY`, merchant, amount, collection. The delivery (attempt, `DELIVERED`, custody `CUSTOMER`, history, existing `DELIVERY_FEE`) and the collection (`CodCollection` with the parcel's driver, recorded by the driver user; `GOODS` ledger entry when goods > 0; `COD_COLLECTED` history) are one transaction: any failure writes nothing. **Retries:** the same `idempotencyKey` with the same body returns 200 with the current `ParcelDetail` and writes nothing; the same key with a different body is 409 `IDEMPOTENCY_KEY_REUSED`; a new key after success gets 409 `REVISION_CONFLICT` or `INVALID_TRANSITION`. A customer who cannot pay is recorded with `failed` and `COD_NOT_AVAILABLE` (OD-145). The staff `/parcels/:id/transition` and `/parcels/:id/attempts` use the same checks, codes and idempotency for COMPANY_ADMIN when `STAFF_COD_DELIVERY_ENFORCED` is on (OD-155..OD-158; methods CASH, BANK_TRANSFER, CARD).

### 3.4 Location sharing — Available (PR-4)

| Method | Path | Body | 200 `data` | Errors |
| --- | --- | --- | --- | --- |
| GET | `/driver/location/sharing` | — | `{ sharing: true, sessionId, revision, startedAt }` or `{ sharing: false, revision }` (OD-138) | 401; 403 `DRIVER_OFFBOARDED` (suspended drivers can read) |
| POST | `/driver/location/sharing` | `{ consent: true, expectedRevision: integer ≥0 }` | `{ sessionId, revision, sharing: true }` | 400 no consent (no code); 403 `DRIVER_SUSPENDED` / `DRIVER_OFFBOARDED`; 409 `REVISION_CONFLICT` (stale `expectedRevision`) / `SHARING_ALREADY_ACTIVE` |
| DELETE | `/driver/location/sharing/:sessionId` | — | `{ revision, sharing: false }` | 400 `SHARING_NOT_ACTIVE` (not the current session; a malformed id has no code); 403 `DRIVER_OFFBOARDED` |
| POST | `/driver/location` | `{ sessionId, sequence: 1.., latitude, longitude, capturedAt: ISO-Z with ms, accuracy?: m 0..10000, speed?: m/s 0..100, heading?: 0..<360 }` | `{ accepted: true }` | 400 invalid or stale point (no code); 400 `SHARING_NOT_ACTIVE` (session stopped, replaced or not this driver's); 403 `DRIVER_SUSPENDED` / `DRIVER_OFFBOARDED`; 409 `LOCATION_OUT_OF_ORDER` (`sequence` or `capturedAt` not increasing); 429 `RATE_LIMITED` faster than one accepted point every 2 s |

- Only the latest point is stored (OD-121). A driver is shown online to the company admin only while sharing and a point is fresher than 45 seconds.
- Sharing requires explicit consent and is stopped by the driver. A suspended driver cannot start sharing or send points (OD-118) but can still stop sharing (OD-140).
- Suspension, offboarding and access revocation end the active session in the same transaction and clear the latest point, so the driver leaves Live Tracking at once (OD-139). The old `sessionId` then gets 400 `SHARING_NOT_ACTIVE`; after reinstatement the driver must consent again (a new session).
- `revision` counts every change to the driver's sharing state (start, each accepted point, stop, end by OD-139). Send the `revision` from the last start or stop response as the next `expectedRevision`; the first start sends `0`.
- After process death or a reinstall, call `GET /driver/location/sharing` (OD-138): resume with the returned `sessionId` (the next `sequence` must be higher than any sent before; if unknown, stop and start a new session) or stop it; when `sharing` is false use its `revision` as `expectedRevision`.
- Recommended send interval: every 10 s while moving and every 30 s when stationary (well inside the 45 s Online window; the server minimum is 2 s). Never queue or replay old points.
- A point is refused (400, no code) when `capturedAt` is more than 120 s old, more than 30 s in the future or before the sharing start, when a body field is unknown (including any worker or company id), or when the move from the last point is physically implausible. Do not replay refused points.
- 400 messages on these routes are a single string, not a list.

## 4. Driver state machine (v1)

| Action | Allowed from | Result status | Custody | Ledger / side effects |
| --- | --- | --- | --- | --- |
| start-delivery | `ASSIGNED`, `FAILED_DELIVERY` | `OUT_FOR_DELIVERY` | `DRIVER` (OD-116 interim: the driver's tap is the receipt confirmation) | History entry with the driver as actor |
| delivered | `OUT_FOR_DELIVERY`, when `amountToCollect` = 0, or with the exact CASH amount when COD delivery is on (OD-147) | `DELIVERED` | `CUSTOMER` | Existing `DELIVERY_FEE` merchant-ledger charge; attempt recorded; with an amount: `CodCollection`, `GOODS` entry and `COD_COLLECTED` in the same write |
| failed | `OUT_FOR_DELIVERY` | `FAILED_DELIVERY` | unchanged | Attempt recorded with reason; no fee (OD-113); no automatic return (BR-022) |

Every other transition stays with company staff. Only the assigned driver may act. Account states:

| Driver state | Auth endpoints | Tasks / parcel reads | Actions and location start |
| --- | --- | --- | --- |
| Active | yes | yes | yes |
| Suspended (BR-118, OD-118) | yes (login kept) | yes (read-only) | 403 `DRIVER_SUSPENDED` |
| Offboarded (BR-117, OD-118) | `me` reports `offboarded: true` | 403 `DRIVER_OFFBOARDED` | 403 `DRIVER_OFFBOARDED` |
| Access revoked | 401 (session ended; sign-in fails) | 401 | 401 |

## 5. Error codes

| Code | HTTP | Meaning | Status |
| --- | --- | --- | --- |
| `INVALID_CREDENTIALS` | 401 | Phone or password wrong, or the account cannot sign in | Available |
| `RATE_LIMITED` | 429 | Too many sign-in or activation attempts, or location points closer than 2 s (PR-4); see `retryAfterSeconds` / `Retry-After` | Available |
| `DRIVER_REQUIRED` | 403 | A non-driver token on a driver route | Available |
| `DRIVER_ENDPOINT_ONLY` | 403 | A driver token on a staff route | Available |
| `PLAN_LIMIT_REACHED` | 409 | Company plan limit (OD-90); not expected on driver routes | Available (shared) |
| `SUBSCRIPTION_READ_ONLY` | 409 | The company subscription is read-only (OD-98); drivers get a generic message. In-flight parcel work and location stay allowed | Available (shared) |
| `PARCEL_NOT_FOUND` | 404 | No such parcel assigned to this driver | Available (PR-2) |
| `DRIVER_OFFBOARDED` | 403 | The driver is offboarded | Available (PR-2) |
| `DRIVER_SUSPENDED` | 403 | The driver is suspended; read-only | Available (PR-3) |
| `REVISION_CONFLICT` | 409 | Stale `revision` (PR-3) or `expectedRevision` (PR-4) | Available (PR-3) |
| `INVALID_TRANSITION` | 409 | The action is not allowed from the current status | Available (PR-3) |
| `COD_REQUIRED` | 409 | The parcel has an amount to collect and COD delivery is off, or `amount` / `currency` / `idempotencyKey` is missing | Available (PR-3; OD-147) |
| `AMOUNT_MISMATCH` | 409 | `amount` is not exactly `amountToCollect`; `details: { amountToCollect, currency }` | Available behind `DRIVER_COD_DELIVERY_ENABLED` (OD-145) |
| `COLLECTION_EXISTS` | 409 | The parcel already has a recorded collection | Available behind `DRIVER_COD_DELIVERY_ENABLED` |
| `IDEMPOTENCY_KEY_REUSED` | 409 | The `idempotencyKey` was used for a different request | Available behind `DRIVER_COD_DELIVERY_ENABLED` |
| `SHARING_ALREADY_ACTIVE` | 409 | Location sharing is already on; stop it with its `sessionId` first | Available (PR-4) |
| `SHARING_NOT_ACTIVE` | 400 | The `sessionId` is not this driver's active (for stop: current) sharing session | Available (PR-4) |
| `LOCATION_OUT_OF_ORDER` | 409 | Duplicate or older `sequence` / `capturedAt`; drop the point | Available (PR-4) |

A 401 without a code always means "session ended or token invalid". A 400 without a code is input validation.

## 6. Failed-delivery reasons (OD-120)

| Code | العربية | English |
| --- | --- | --- |
| `CUSTOMER_UNREACHABLE` | تعذّر التواصل مع العميل | Customer unreachable |
| `CUSTOMER_NOT_AVAILABLE` | العميل غير متواجد | Customer not available |
| `CUSTOMER_REFUSED` | العميل رفض الاستلام | Customer refused the parcel |
| `CUSTOMER_REQUESTED_RESCHEDULE` | العميل طلب موعدًا آخر | Customer asked for another time |
| `WRONG_ADDRESS` | العنوان غير صحيح | Wrong address |
| `ADDRESS_INACCESSIBLE` | تعذّر الوصول إلى العنوان | Address not accessible |
| `COD_NOT_AVAILABLE` | المبلغ غير متوفر لدى العميل | Customer cannot pay the amount |
| `DAMAGED` | الطرد تالف | Parcel damaged |
| `OTHER` | سبب آخر (الملاحظة مطلوبة) | Other (note required) |

## 7. Shared values

- `ShipmentStatus`: `CREATED`, `RECEIVED_FROM_MERCHANT`, `AT_WAREHOUSE`, `ASSIGNED`, `OUT_FOR_DELIVERY`, `DELIVERED`, `FAILED_DELIVERY`, `RETURN_IN_PROGRESS`, `RETURNED_TO_WAREHOUSE`, `RETURNED_TO_MERCHANT`, `CANCELLED` (legacy values may appear in old data: `READY_FOR_DISPATCH`, `PICKED_UP`, `RESCHEDULED`, `ON_HOLD`, `RETURNED`). Status tones follow `frontend/components/ui/status-map.ts`.
- `ShipmentPriority`: `NORMAL`, `HIGH`, `URGENT`.
- Currencies: `ILS` (2), `USD` (2), `EUR` (2), `JOD` (3).

## 8. Deployment note (rate limiting)

`TRUST_PROXY` is off by default: the server uses the TCP peer address and ignores `X-Forwarded-For`. Behind a reverse proxy, set `TRUST_PROXY` to the hop count (1..5) or a comma-separated list of proxy addresses / CIDR ranges (`loopback`, `linklocal`, `uniquelocal` also accepted) so each phone is rate limited by its own address. `true` is refused.

## 9. v1.1 additions — Available (`feature/driver-api-v1-1`)

Additive only (OD-169..OD-173). Every v1 endpoint, query and response shape above is unchanged; an app built before v1.1 keeps working and never sends `q`. Common rules for the new reads:

- Signed-in driver only; the company and the driver come from the token and the persisted driver account (§1). A staff token is 403 `DRIVER_REQUIRED`; revoked access is 401.
- Suspended drivers read everything here (OD-118 read-only, OD-173); offboarded drivers get 403 `DRIVER_OFFBOARDED` on history, search and the day summary, but may read `app-config` (like `auth/me`).
- No rate limit beyond the v1 reads (v1 has none on `GET /driver/tasks` and `GET /driver/parcels/:id`); nothing here writes.
- Money is a server decimal string in the company currency with a `currency` field (OD-123; one currency per company, OD-02). The app formats it and never adds amounts.
- Business days are Asia/Hebron calendar dates (OD-29, `backend/src/common/business-time.ts`); bounds are compared as instants, never as text (OD-152).

### 9.1 History — `GET /driver/tasks/history`

The outcomes this driver recorded (OD-169): every DELIVERED and FAILED attempt whose actor is the signed-in driver user (`parcel_attempts`, the immutable record the driver actions write). A failed parcel stays an open task in `GET /driver/tasks` while its failed attempt is also in the history; a parcel failed twice and then delivered has three entries. Attempts recorded by staff on the driver's parcel are not the driver's and are not listed.

| Query | Rule |
| --- | --- |
| `status?` | `DELIVERED` \| `FAILED_DELIVERY` (other values 400) |
| `from?`, `to?` | `YYYY-MM-DD` business dates, both inclusive. Default `to` = today, `from` = `to` − 29 days (30 days). More than 90 days inclusive: 400 `HISTORY_RANGE_TOO_LARGE` with `details: { maxDays: 90 }`; `from` after `to`: 400 `INVALID_DATE_RANGE`; an impossible date (2026-02-30): 400 `INVALID_DATE`; a wrong format: 400 (validation, no code). |
| `q?` | Search, §9.2 (history form: tracking number, recipient name, locality, area; never phone or street). |
| `page`, `pageSize` | §1 (pages of 25 by default, OD-134). |

Order: `finalizedAt` newest first, then `id` descending (stable; pages of an unchanged list are exact).

`200 data`: `{ items: HistoryItem[], total, totals: { all, delivered, failed }, page, pageSize, from, to }`. `total` is for the current filter; `totals` count the same range and `q` per outcome (no extra request per tab); `from`/`to` echo the resolved range.

`HistoryItem` (data minimization: no phone, street or composed `destination`, landmark, coordinates, notes, merchant, fees or headquarters data):

| Field | Type | Notes |
| --- | --- | --- |
| `id` | uuid | The history entry (the attempt). |
| `parcelId` | uuid | |
| `trackingNumber` | string \| null | As stored, any format (OD-27, legacy `FL-` kept, OD-168). |
| `status` | `DELIVERED` \| `FAILED_DELIVERY` | The outcome of this entry, not the parcel's current status. |
| `finalizedAt` | ISO-8601 UTC | When the driver recorded it. |
| `recipientName`, `destinationLocality`, `destinationArea` | string \| null | |
| `amountToCollect` | decimal string | `collectionTotal()` of the parcel. |
| `currency` | `ILS` \| `USD` \| `EUR` \| `JOD` | |
| `collectedAmount`, `collectionMethod` | decimal string \| null, `CASH` \| … \| null | Only on a DELIVERED entry whose collection this driver recorded. |
| `failureReason` | OD-120 code \| null | Only on FAILED_DELIVERY entries. |

Example: `GET /driver/tasks/history?status=DELIVERED&from=2026-12-05&to=2026-12-11`

```json
{ "items": [{ "id": "…", "parcelId": "…", "trackingNumber": "5448604107", "status": "DELIVERED",
  "finalizedAt": "2026-12-11T08:14:03.512000Z", "recipientName": "سارة", "destinationLocality": "Nablus",
  "destinationArea": "Rafidia", "amountToCollect": "480.00", "currency": "ILS", "collectedAmount": "480.00",
  "collectionMethod": "CASH", "failureReason": null }],
  "total": 1, "totals": { "all": 3, "delivered": 1, "failed": 2 }, "page": 1, "pageSize": 25,
  "from": "2026-12-05", "to": "2026-12-11" }
```

### 9.2 Search — `q` on `GET /driver/tasks` and `GET /driver/tasks/history`

`q` is optional. After trimming it must be 2..64 characters, else 400 (validation, no code); old apps that send no `q` are unaffected. Matching is case-insensitive and only within the caller's own rows (the open tasks of §3.2, or the history of §9.1); `status`, the OD-136 order, paging and `total` apply together with `q` (OD-170).

| Form | Tasks | History |
| --- | --- | --- |
| Tracking number, spaces and dashes ignored on both sides, part of the number allowed: `544860`, `544 860 4107`, `FL-19F4` | yes | yes |
| Recipient name: Arabic letter variants (أ إ آ → ا, ة → ه, ى → ي) and tashkeel folded as the company lookup search does; Latin case-insensitive; every word must match | yes | yes |
| Locality, area | yes | yes |
| Street (the composed `destination`, which also holds the landmark) | yes | no |
| Recipient phone by suffix: a phone-like query with at least 4 digits matches the end of `recipientPhone`; a national number `059 912 3456` also matches its E.164 form | yes | no |

Arabic-Indic and Persian digits are read as Latin digits. A tracking or phone match does not need every word to match.

### 9.3 Day summary — `GET /driver/summary/day?date=YYYY-MM-DD`

`date` is a business date (default today in Asia/Hebron); an invalid date is 400. One query, no per-task reads (OD-171).

`200 data`:

```json
{ "date": "2026-12-11", "timeZone": "Asia/Hebron",
  "assigned": 2, "outForDelivery": 1, "deliveredToday": 2, "failedToday": 1,
  "cod": { "currency": "ILS", "expectedOpen": "187.50", "collectedToday": "480.00", "codDeliveriesToday": 1 } }
```

| Field | Meaning |
| --- | --- |
| `assigned`, `outForDelivery` | The driver's open tasks in that status now (whatever `date` is). |
| `deliveredToday`, `failedToday` | DELIVERED / FAILED entries of §9.1 recorded on `date` (the same rows the history lists for that day). |
| `cod.expectedOpen` | Sum of `amountToCollect` over the driver's open tasks (ASSIGNED, OUT_FOR_DELIVERY, FAILED_DELIVERY) now. |
| `cod.collectedToday`, `cod.codDeliveriesToday` | Sum and count of the collections this driver recorded on `date` (one per COD delivery). |
| `cod.currency` | The company currency. A company has exactly one currency (OD-02), so there is one entry. |

### 9.4 App configuration — `GET /driver/app-config`

`Cache-Control: private, max-age=300`. Any signed-in driver with an account may read it, including suspended and offboarded drivers (no company or personal data); a staff token is 403 `DRIVER_REQUIRED`, revoked access 401 (OD-172, OD-173).

```json
{ "android": { "minSupportedVersion": "1.2.0", "latestVersion": "1.4.0" },
  "ios": { "minSupportedVersion": null, "latestVersion": null },
  "flags": { "codDeliveryEnabled": false } }
```

- Versions come from `DRIVER_APP_MIN_VERSION_ANDROID`, `DRIVER_APP_MIN_VERSION_IOS`, `DRIVER_APP_LATEST_VERSION_ANDROID`, `DRIVER_APP_LATEST_VERSION_IOS` (semantic versions, build metadata allowed; empty or missing = `null`, meaning no minimum / unknown latest). A value that is not a semantic version, or a minimum above the latest, stops the backend at startup with the variable's name.
- `flags.codDeliveryEnabled` is `DRIVER_COD_DELIVERY_ENABLED` exactly as the delivered endpoint reads it (OD-147), read on every request. `locationSharingEnabled` is not returned: no such server flag exists.
- `flags.requireCustodyBeforeStart` (additive, §10): the signed-in driver's own company switch, from the token's company. `false` unless the company admin turned it on. Old apps ignore it.
- Enforcement is in the app only and soft: no endpoint refuses an old app because of its version.

### 9.5 v1.1 error codes

| Code | HTTP | Meaning |
| --- | --- | --- |
| `HISTORY_RANGE_TOO_LARGE` | 400 | The history range is more than 90 days; `details: { maxDays: 90 }` |
| `INVALID_DATE_RANGE` | 400 | `from` is after `to` |
| `INVALID_DATE` | 400 | A `YYYY-MM-DD` value that is not a calendar date |

## 10. v1.1 custody confirmation — Available (`feature/custody-backend`)

Additive only (OD-229..OD-232). Every v1 and v1.1 endpoint and shape above is unchanged; `GET /driver/tasks` and `GET /driver/parcels/:id` gain no field. An app built before this change keeps working exactly as today while the company switch is off.

"Confirmed custody" is `custody = DRIVER` on a parcel assigned to the driver (OD-03: custody moves only when the receiver confirms). A parcel is **waiting for receipt** when it is assigned to the driver, its status is `ASSIGNED` or `FAILED_DELIVERY`, and it is not in DRIVER custody. Confirming moves custody to DRIVER, keeps the status and adds 1 to `revision`. The history gets one `PHYSICAL_RECEIPT_CONFIRMED` row with the driver, the server instant and `source` (`MANUAL`; `SCAN` is reserved for the camera scanner).

Rules for every endpoint below: signed-in driver only (staff 403 `DRIVER_REQUIRED`, revoked 401, offboarded 403 `DRIVER_OFFBOARDED`). Only the driver's own parcels in the token's company. No headquarters or warehouse address is returned (OD-38). No rate limit, like the v1 task actions; a batch has at most 25 items.

### 10.1 Waiting for receipt — `GET /driver/custody/pending`

Query: `page` (default 1), `pageSize` (1..100, default 50). Order: priority (URGENT, HIGH, NORMAL), then created, then id (OD-136). Suspended drivers may read it (OD-118).

`200 data`: `{ items: PendingItem[], total, page, pageSize }`. `PendingItem`: `parcelId`, `trackingNumber` (as stored, any format), `status` (`ASSIGNED` \| `FAILED_DELIVERY`), `priority`, `recipientName`, `destinationLocality`, `destinationArea`, `pieces`, `revision`. No phone, street, coordinates, money or merchant.

```json
{ "items": [{ "parcelId": "…", "trackingNumber": "5448604107", "status": "ASSIGNED", "priority": "URGENT",
  "recipientName": "سارة", "destinationLocality": "Nablus", "destinationArea": "Rafidia", "pieces": 1, "revision": 3 }],
  "total": 1, "page": 1, "pageSize": 50 }
```

### 10.2 Tracking number input

The server reads the number the driver typed (or, later, scanned):

- Arabic-Indic and Persian digits become Latin digits. Spaces and dashes are ignored. Case is ignored.
- Digits only: a valid number has 10 digits, a first digit from 1 to 9, and a correct Luhn check digit (OD-27). `544 860 4107`, `544-860-4107` and `5448604107` are the same number.
- Otherwise a legacy reference: `FL-` followed by letters and digits (OD-168). `fl 19f4` matches the stored `FL-19F4`.
- Anything else is `INVALID_NUMBER`, and nothing is looked up.

### 10.3 Confirm one — `POST /driver/custody/confirm`

Body: `{ "trackingNumber": string (max 64), "revision"?: integer ≥ 1, "source"?: "MANUAL" | "SCAN" }` (default `MANUAL`). When `revision` is sent, a stale value is a conflict.

| Result | HTTP | `code` | When |
| --- | --- | --- | --- |
| `CONFIRMED` | 200 | — | Custody moved to the driver now |
| `ALREADY_CONFIRMED` | 200 | — | The driver already holds it. A replay returns this, even with the old `revision`, and writes nothing |
| `INVALID_NUMBER` | 400 | `INVALID_NUMBER` | §10.2 |
| `NOT_FOUND_OR_NOT_YOURS` | 404 | `NOT_FOUND_OR_NOT_YOURS` | No parcel of this driver has that number. Another driver's, another company's, an unassigned and a non-existent parcel give the same body |
| `NOT_READY` | 409 | `NOT_READY` | The driver's parcel is in a status that cannot be received (for example DELIVERED) |
| `REVISION_CONFLICT` | 409 | `REVISION_CONFLICT` | `revision` is stale |

Plus 403 `DRIVER_SUSPENDED` for a suspended driver (OD-118); nothing changes.

`200 data`: `{ "result": "CONFIRMED", "trackingNumber": "5448604107", "parcelId": "…", "revision": 4 }`. `trackingNumber` is the stored form.

### 10.4 Confirm several — `POST /driver/custody/confirm-batch`

Body: `{ "items": [{ "trackingNumber": string, "revision"?: integer }] (1..25), "source"?: "MANUAL" | "SCAN" }`. More than 25, none, or a non-string number is 400 for the whole request. Items are decided in order in one transaction; a number repeated in the same batch is `ALREADY_CONFIRMED` the second time.

`200 data`: `{ results: [{ trackingNumber, result, parcelId, revision }], confirmed }`. There is one result per item, in the request's order. `result` is one of the values in §10.3. For `NOT_FOUND_OR_NOT_YOURS` and `INVALID_NUMBER`, `trackingNumber` echoes the trimmed input, and `parcelId` and `revision` are `null`. Otherwise `trackingNumber` is the stored number and `revision` is the parcel's current revision. `confirmed` counts the `CONFIRMED` results.

```json
{ "results": [
  { "trackingNumber": "5448604107", "result": "CONFIRMED", "parcelId": "…", "revision": 4 },
  { "trackingNumber": "544 860 4108", "result": "INVALID_NUMBER", "parcelId": null, "revision": null },
  { "trackingNumber": "1234567897", "result": "NOT_FOUND_OR_NOT_YOURS", "parcelId": null, "revision": null }],
  "confirmed": 1 }
```

### 10.5 Company switch and start-delivery

`companies.requireCustodyBeforeStart`, default `false` (OD-232). The driver reads it in `GET /driver/app-config` `flags.requireCustodyBeforeStart` (private cache of 5 minutes, so the server decides in any case).

- `false`: `start-delivery` is exactly as in §3.3. The driver's tap counts as receipt (OD-116).
- `true`: `start-delivery` on a parcel not in DRIVER custody returns 409 `CUSTODY_REQUIRED` and nothing changes. The status check runs first, so `INVALID_TRANSITION` still wins. After a confirmation (§10.3, or an admin override) the same call succeeds. A FAILED_DELIVERY parcel the driver still holds restarts without a new confirmation.

Staff (no UI yet):

- `PATCH /company/settings/custody` `{ "revision", "requireCustodyBeforeStart": true | false }`, with the `x-fleetora-company-context` header: COMPANY_ADMIN only, audited. `GET /company/profile` returns `requireCustodyBeforeStart`.
- `POST /parcels/:id/custody-override` `{ "revision", "reason": 1..500 characters }`: COMPANY_ADMIN only (OD-231). Same states as a driver confirmation. It writes a `CUSTODY_RECORDED` history row with the reason and `source: ADMIN_OVERRIDE`.

### 10.6 Custody error codes

| Code | HTTP | Meaning |
| --- | --- | --- |
| `INVALID_NUMBER` | 400 | The tracking number is not a valid 10-digit number or `FL-` reference (§10.2) |
| `NOT_FOUND_OR_NOT_YOURS` | 404 | No parcel of this driver has that number; never says whether it exists elsewhere |
| `NOT_READY` | 409 | The driver's parcel cannot be received in its status |
| `REVISION_CONFLICT` | 409 | As in §5 |
| `CUSTODY_REQUIRED` | 409 | `start-delivery` with the company switch on and no confirmed custody |

### 10.7 Staff moves and the staff custody view (OD-234)

- **Switch off:** unchanged. A staff `POST /parcels/:id/location` with `custody: DRIVER` counts as before.
- **Switch on:** the same staff move is still accepted and recorded (`CUSTODY_RECORDED`), but it does not confirm custody. The parcel stays waiting for the driver:
  - it appears in `GET /driver/custody/pending`;
  - `confirm` / `confirm-batch` answer `CONFIRMED` (not `ALREADY_CONFIRMED`);
  - `start-delivery` returns 409 `CUSTODY_REQUIRED`;
  - the COMPANY_ADMIN override is accepted.
  The wait ends with the driver's confirmation, the override, or any later status change of the parcel.
- **Staff parcel details** (`GET /parcels/:id`) gain an additive top-level `custody`. It is present only when the switch is on or the parcel has a driver confirmation or an override, and it is never on driver or merchant reads:

```json
{ "custody": { "state": "OVERRIDDEN_BY_ADMIN", "requireCustodyBeforeStart": true,
  "override": { "reason": "Phone lost at the dock", "actor": { "name": "…", "role": "COMPANY_ADMIN" }, "occurredAt": "2026-12-11T10:02:03.120Z" } } }
```

`state` is `NOT_APPLICABLE`, `AWAITING_DRIVER`, `CONFIRMED_BY_DRIVER` or `OVERRIDDEN_BY_ADMIN`. `override` is null unless the state is `OVERRIDDEN_BY_ADMIN`. Staff history items carry `source` (`MANUAL`, `SCAN`, `ADMIN_OVERRIDE` or null).

## 11. Proof of delivery — Available behind `DRIVER_POD_ENABLED` (`feature/pod-backend`, OD-235, OD-236)

Additive only. With the flag off, or with policy `NONE` (the default), every endpoint and shape above is unchanged.

### 11.1 Policy and requirement

The company default `proofOfDeliveryPolicy` is `NONE`, `RECIPIENT_NAME` or `PHOTO`. A per-merchant override exists in the model, with no UI yet. A parcel's requirement is the override, then the default. The driver sees:

- `proofRequirement` on `GET /driver/tasks` items and on `GET /driver/parcels/:id`, only when it is `RECIPIENT_NAME` or `PHOTO`. An absent field means no proof is needed.
- `flags.proofOfDeliveryPolicy` in `GET /driver/app-config`, only while the feature is on.
- `deliveryProof: { recipientName, recordedAt, photo: boolean }` on `GET /driver/parcels/:id` after a delivery with proof. It never carries the photo.

### 11.2 Upload — `POST /driver/parcels/:id/proof`

Multipart, with one JPEG in the field `photo` (at most 1.5 MB, 200..4096 px) and the header `Idempotency-Key: <16..100 of A-Za-z0-9_->`. The parcel must be the driver's own, OUT_FOR_DELIVERY, and its requirement must be `PHOTO`. The server re-encodes the photo (at most 1600 px, no metadata) and stores it encrypted. The same key with the same bytes returns the same `proofId`.

`201 data`: `{ "proofId": "…" }`

| Code | HTTP | When |
| --- | --- | --- |
| `PROOF_DISABLED` | 409 | The feature is off |
| `PROOF_KEY_REQUIRED` | 400 | No or malformed `Idempotency-Key` |
| `PROOF_FILE_REQUIRED` | 400 | No single `photo` part |
| `PROOF_EMPTY` | 400 | Empty file |
| `PROOF_TOO_LARGE` | 413 | Over 1.5 MB |
| `PROOF_TYPE` | 415 | Not `image/jpeg`, or not JPEG bytes |
| `PROOF_INVALID_IMAGE` | 400 | Damaged, or data after the image |
| `PROOF_DIMENSIONS` | 400 | Shorter side under 200 px or longer side over 4096 px |
| `PROOF_NOT_REQUIRED` | 409 | The parcel's requirement is not `PHOTO` |
| `IDEMPOTENCY_KEY_REUSED` | 409 | The key was used for another photo or parcel |
| `PARCEL_NOT_FOUND` / `INVALID_TRANSITION` / `DRIVER_SUSPENDED` | 404 / 409 / 403 | As in §5 |

### 11.3 Delivered with proof

`POST /driver/parcels/:id/delivered` also accepts `recipientName` (string) and `proofId` (uuid). Both are ignored for `NONE`.

| Requirement | Needs | Missing | Wrong |
| --- | --- | --- | --- |
| `RECIPIENT_NAME` | `recipientName`, 2..80 characters after trimming | 409 `PROOF_REQUIRED` | 409 `PROOF_INVALID` |
| `PHOTO` | `recipientName` and the `proofId` of an unattached photo of this parcel uploaded by this driver | 409 `PROOF_REQUIRED` | 409 `PROOF_INVALID` |

With an amount to collect, the COD rules of §3.3 come first (`COD_REQUIRED`, `AMOUNT_MISMATCH`, …), then the proof. The delivery, the collection and the proof are one write. The COD idempotent replay is unchanged.

```json
{ "revision": 4, "amount": "480.00", "currency": "ILS", "idempotencyKey": "…", "recipientName": "سارة", "proofId": "…" }
```

### 11.4 Staff

- `PATCH /company/settings/proof` `{ revision, proofOfDeliveryPolicy }` with `x-fleetora-company-context`: COMPANY_ADMIN only, audited. `GET /company/profile` returns `proofOfDeliveryPolicy`.
- `GET /parcels/:id` carries `proof: { recipientName, recordedAt, photo: { takenAt, byteSize } | null, purged }` for COMPANY_ADMIN and OPERATIONS only, when a proof exists.
- `GET /parcels/:id/proof/photo`: the decrypted JPEG, sent with `Cache-Control: private, no-store`, `nosniff` and a sandbox CSP. It is for COMPANY_ADMIN and OPERATIONS; ACCOUNTANT and WAREHOUSE get 403, and another company gets 404. Each view is audited (`PROOF_PHOTO_VIEWED`, ids only).

### 11.5 Retention

`npm run pod:purge`, run daily. After `DRIVER_POD_RETENTION_DAYS` (default 180) the photo file and its size are deleted and the recipient name is cleared. One `PROOF_PURGED` history row stays as a tombstone, and the delivery itself stays. Unattached uploads are deleted after one day.

## 12. Driver identity and account — `feature/driver-identity-backend` (OD-238..OD-243)

Additive only. Every endpoint and shape above keeps its contract: old app builds ignore the new fields, and a staff create or edit without `identity` behaves exactly as before.

### 12.1 Driver: additive fields on `GET /driver/auth/me`

After the v1 fields: `nationalIdMasked` (`"••••••123"` or `null`), `license: { groups: LicenseGroup[], expiresOn: "YYYY-MM-DD" | null, status }`, `profilePhoto: boolean`, `mustChangePassword: boolean`. The full national ID, the license photos and the email are never returned to the driver.

- `LicenseGroup`: `MOTORCYCLE`, `PRIVATE`, `CARGO_LIGHT`, `CARGO_HEAVY`, `TRAILER`, `PUBLIC_TAXI`, `PUBLIC_BUS`, `TRACTOR`, `OTHER` (OD-238).
- `status`: `OK`, `EXPIRING_30` (8..30 days left), `EXPIRING_7` (0..7), `EXPIRED` (from the day after the expiry date), `INCOMPLETE` (groups, expiry or front photo missing, unless the date already shows it expired). Calendar dates in Asia/Hebron (OD-29, OD-241).
- Sign-in, refresh and `me` add `mustChangePassword: true` only after a staff reset (OD-242).

### 12.2 Driver: profile photo

| Method | Path | Auth | Request | Response | Errors |
| --- | --- | --- | --- | --- | --- |
| PUT | `/driver/me/photo` | access token | multipart, one file in `photo`, `image/jpeg`, at most 300 KB | `{ profilePhoto: true }` | 400 `FILE_REQUIRED`, `FILE_INVALID_IMAGE`, `FILE_DIMENSIONS`; 413 `FILE_TOO_LARGE`; 415 `FILE_TYPE`; 403 `DRIVER_OFFBOARDED`; 503 `DOCUMENTS_UNAVAILABLE` |
| GET | `/driver/me/photo` | access token | — | JPEG bytes, `Cache-Control: private, no-store` | 404 `PHOTO_NOT_SET` |

Only the driver's own photo. The server checks the JPEG magic bytes, rejects appended data, re-encodes it to at most 512 px on the long side and strips EXIF, GPS, XMP and ICC. The previous photo is deleted after the switch commits.

### 12.3 Driver: password

| Method | Path | Auth | Request | Response | Errors |
| --- | --- | --- | --- | --- | --- |
| POST | `/driver/auth/change-password` | access token | `{ currentPassword, newPassword }` (existing policy: 6+ characters, one uppercase, byte limit) | a new session, same shape as sign-in | 400 `CURRENT_PASSWORD_INVALID`, `PASSWORD_UNCHANGED`; 409 `PASSWORD_CHANGED_ELSEWHERE` |
| POST | `/driver/auth/forgot-password` | public | `{ phone }` | always `{ accepted: true, resendAfterSeconds: 60, expiresInMinutes: 10 }` | 429 `RATE_LIMITED` |
| POST | `/driver/auth/forgot-password/confirm` | public | `{ phone, code: "6 digits", newPassword }` | `{ reset: true }` | 400 `RESET_CODE_INVALID` with `details.attemptsRemaining`; 429 `RESET_CODE_LOCKED` (phone) or `RATE_LIMITED` (network source), with `retryAfterSeconds` |
| POST | `/driver/email/verify` | public | `{ token }` from the confirmation email | `{ verified: true }` | 400 `EMAIL_LINK_INVALID`; 429 `RATE_LIMITED` |

- Changing the password ends every session of the driver (other phones get 401) and clears `mustChangePassword`.
- Forgot password (OD-243): a code is emailed only to an active driver with a **verified** email, at most once every 60 seconds. The answer is identical for unknown phones, drivers without an email and drivers with one. The code has 6 digits, is valid 10 minutes, works once and dies after 5 wrong tries. Failures are counted per phone (5 per 15 minutes, unknown phones included) and per network source (20 per 15 minutes); successes are not counted. Requests for a code use the recovery limiter (3 per source and phone, 5 per phone, 50 per source in 15 minutes). A successful reset ends every session. Delivery goes through `DriverRecoveryChannel`; email is the only channel built (Mailpit locally).
- While `mustChangePassword` is set, every driver endpoint except `auth/me` and `auth/change-password` (and refresh and logout, which use the refresh token) answers 403 `PASSWORD_CHANGE_REQUIRED`.

### 12.4 Staff: create and edit with identity

`POST /drivers` and `PATCH /drivers/:id` accept an optional `identity` object next to the existing fields:

`{ nationalId, licenseGroups: LicenseGroup[], licenseExpiresOn: "YYYY-MM-DD", licensePrintedCode (1..8), licenseNumber (1..30), licenseAuthority: "PALESTINIAN_MOTC" | "ISRAELI" | "OTHER", licenseFrontFileId, licenseBackFileId, email }`

- **Create with `identity`** (the new path, OD-239) requires `nationalId`, `licenseGroups`, `licenseExpiresOn` (today or later) and `licenseFrontFileId`; else 400 `DRIVER_IDENTITY_REQUIRED` with `details.fields`. `licenseAuthority` defaults to `PALESTINIAN_MOTC`. **Create without `identity`** is the original contract, unchanged; such drivers, like every existing driver, show `INCOMPLETE` and are never blocked.
- **Edit** changes only the fields present; `null` clears an optional field or a photo. A replaced or cleared photo file is deleted after commit.
- `nationalId`: 9 digits after Arabic-Indic and Persian digits are converted and spaces and dashes removed; else 400 `NATIONAL_ID_INVALID`. A duplicate in the same company is 409 `DRIVER_ID_ALREADY_EXISTS`; other companies are never consulted. A failed check digit adds `warnings: ["NATIONAL_ID_CHECK_DIGIT"]` to the response and never blocks (OD-240).
- Dates: 400 `LICENSE_EXPIRY_INVALID` for an impossible date, `LICENSE_EXPIRY_PAST` for a past date on create.
- A new `email` is unverified until the driver opens the link in the confirmation email (valid 7 days).

### 12.5 Staff: documents, reveal and reset

COMPANY_ADMIN and OPERATIONS only (`manageDrivers`); ACCOUNTANT, WAREHOUSE and drivers get 403; another company's driver is 404. Every request carries the `x-fleetora-company-context` header.

| Method | Path | Request | Response | Audit (`driver_access_events`, ids only) |
| --- | --- | --- | --- | --- |
| POST | `/drivers/documents?purpose=LICENSE_FRONT\|LICENSE_BACK` | multipart `photo`, JPEG, at most 2 MB | `{ companyId, fileId, purpose }`; reference `fileId` in `identity` | — |
| GET | `/drivers/:id/documents/LICENSE_FRONT\|LICENSE_BACK\|PROFILE_PHOTO` | — | JPEG bytes, `private, no-store` | `DRIVER_LICENSE_PHOTO_VIEWED` / `DRIVER_PROFILE_PHOTO_VIEWED` |
| DELETE | `/drivers/:id/documents/LICENSE_FRONT\|LICENSE_BACK` | — | `{ companyId, deleted }` | — |
| POST | `/drivers/:id/national-id/reveal` | — | `{ companyId, nationalId }` | `NATIONAL_ID_REVEALED` |
| POST | `/drivers/:id/password-reset` | — | `{ companyId, temporaryPassword }`, shown once | `DRIVER_PASSWORD_RESET_BY_STAFF` |

The temporary password (10 characters, upper, lower and digits) is stored only as a hash. The reset ends every session, cancels open reset codes and sets `mustChangePassword`. 409 `DRIVER_ACCOUNT_NOT_ACTIVE` when the driver has no active app account.

### 12.6 Staff: list and detail

List and detail items add `nationalIdMasked`, `identityComplete`, `license: { groups, printedCode, number, authority, expiresOn, status, frontPhoto, backPhoto }`, `profilePhoto`, `email` and `emailVerified`. `GET /drivers` and `GET /drivers/counts` accept `licenseStatus=OK|EXPIRING|EXPIRED|INCOMPLETE` (`EXPIRING` covers `EXPIRING_30` and `EXPIRING_7`). A search equal to a full 9-digit ID finds that driver through the keyed hash only; the full ID is never stored in clear or returned in lists.

### 12.7 Expired license and assignment (OD-241)

A driver whose license date has passed gets 409 `DRIVER_LICENSE_EXPIRED` on every path that gives him new work: `POST /parcels/:id/assignment` (assign and reassign), `POST /parcels/bulk-assignment`, `POST /parcels/:id/location` with `custody: DRIVER`, and the pickup review that sets a pickup driver. Parcels and pickups already assigned stay as they are, and receiving a pickup already assigned to him completes it. A driver without license data is never blocked.

### 12.8 Storage and keys (OD-241)

Documents use encrypted local storage with a `purpose` tag (`LICENSE_FRONT`, `LICENSE_BACK`, `PROFILE_PHOTO`; `INCIDENT_PHOTO` is reserved for the incidents work and nothing uploads it yet). Keys for files, national ID encryption and the national ID hash are derived with HKDF-SHA256 from the existing `POD_ENCRYPTION_KEY`; no new variable. Without it, document and ID endpoints answer 503 `DOCUMENTS_UNAVAILABLE`. Losing or changing the key makes proofs, documents and stored IDs unreadable.

## 13. Incident reports and the notification inbox — `feature/driver-incidents-inbox-backend` (OD-245..OD-248)

Additive only; no existing endpoint changes.

### 13.1 Driver: incident reports

| Method | Path | Request | Response | Errors |
| --- | --- | --- | --- | --- |
| POST | `/driver/incidents` | multipart, `Idempotency-Key` header (16..100 of `A-Za-z0-9_-`); fields below; up to 5 JPEG photos in `photos` | 201 the report (13.2) | 400 `INCIDENT_KEY_REQUIRED`, `INCIDENT_DESCRIPTION_LENGTH`, `INCIDENT_TIME_INVALID`, `INCIDENT_TIME_FUTURE`, `INCIDENT_TIME_TOO_OLD`, `INCIDENT_INJURIES_NOT_ALLOWED`, `INCIDENT_LOCATION_INVALID`, `INCIDENT_TOO_MANY_PHOTOS`, `INCIDENT_UPLOAD_INVALID`, `FILE_INVALID_IMAGE`, `FILE_DIMENSIONS`; 413 `FILE_TOO_LARGE`; 415 `FILE_TYPE`; 404 `PARCEL_NOT_FOUND`; 409 `IDEMPOTENCY_KEY_REUSED`; 429 `RATE_LIMITED` (10 reports per driver per hour); 403 `DRIVER_OFFBOARDED`; 503 `DOCUMENTS_UNAVAILABLE` |
| GET | `/driver/incidents?cursor=` | — | `{ items: [{ id, reference, type, status, occurredAt, createdAt }], nextCursor }`, 25 per page, newest first | 400 `CURSOR_INVALID` |
| GET | `/driver/incidents/:id` | — | the report (13.2) | 404 `INCIDENT_NOT_FOUND` (also for another driver's or company's report) |

Fields: `type` (`ACCIDENT`, `TRAFFIC_VIOLATION`, `VEHICLE_BREAKDOWN`, `PARCEL_DAMAGE_OR_LOSS`, `SAFETY_INCIDENT`, `OTHER`), `description` (10..1000 characters after trimming), optional `occurredAt` (an instant with an offset; default now; not in the future; at most 30 days ago), optional `parcelId` (only a parcel assigned to this driver now or before), optional `injuries` (`true`/`false`, `ACCIDENT` only), optional `latitude` and `longitude` (both, within range; stored once, never updated or tracked). Photos: JPEG only (type and magic bytes), 1.5 MB each, re-encoded without metadata, stored encrypted under random names. A replay with the same key and the same content returns the same report; the same key with other content is 409. A suspended driver may report and read (OD-246); an offboarded driver may not.

Example:

```
POST /driver/incidents
Idempotency-Key: 6f1c2d0e-7a5b-4c1d-9e2f-0a1b2c3d4e5f
Content-Type: multipart/form-data
type=ACCIDENT  description=A car hit the van at a junction.  injuries=false  photos=@front.jpg
```

### 13.2 The report as the driver sees it

`{ id, reference: 42, type, description, occurredAt, createdAt, status: "NEW"|"UNDER_REVIEW"|"RESOLVED", injuries: true|false|null, parcel: { trackingNumber } | null, photoCount, statusHistory: [{ from, to, at }] }`. `reference` is the company's sequence number for reports (the app shows it, for example "#42"). Never staff notes, the handler or other staff details.

### 13.3 Staff: review (COMPANY_ADMIN and OPERATIONS)

ACCOUNTANT, WAREHOUSE and drivers get 403; another company's report is 404. Writes carry the `x-fleetora-company-context` header.

| Method | Path | Request | Response |
| --- | --- | --- | --- |
| GET | `/incidents` | filters `status`, `type`, `workerId`, `parcelId`, `injuries`, `from`, `to` (on `occurredAt`; a date means the Asia/Hebron day), `cursor` | `{ items: [{ id, reference, type, status, occurredAt, createdAt, injuries, driver: { id, name }, parcel: { id, trackingNumber } | null, photoCount }], nextCursor }`, 25 per page |
| GET | `/incidents/counts` | — | `{ NEW, UNDER_REVIEW, RESOLVED }` (navigation badge) |
| GET | `/incidents/:id` | — | the report with `revision`, `location`, `driver`, `parcel`, `handler`, `photos: [{ id, position }]`, `photosPurgedAt`, `history: [{ kind, from, to, actor, at }]`, `notes: [{ id, body, actor, at }]` |
| GET | `/incidents/:id/photos/:photoId` | — | JPEG bytes, `private, no-store`; audited as `INCIDENT_PHOTO_VIEWED` (ids only); 404 `PHOTO_NOT_FOUND` |
| POST | `/incidents/:id/status` | `{ status, revision, note? }` | 200 the report; 409 `INVALID_TRANSITION` or a stale revision (409); 400 `INCIDENT_NOTE_REQUIRED` |
| POST | `/incidents/:id/notes` | `{ body }` (1..1000) | 201 the report |

Transitions: `NEW` → `UNDER_REVIEW` (the actor becomes the handler) → `RESOLVED`; `RESOLVED` → `UNDER_REVIEW` with a required note (kept as an internal note). Each change adds a history entry and an inbox entry for the driver.

### 13.4 Driver: notification inbox

| Method | Path | Request | Response |
| --- | --- | --- | --- |
| GET | `/driver/notifications?cursor=` | — | `{ items: [{ id, type, parcel: { id, trackingNumber } | null, incident: { id, reference, status } | null, createdAt, readAt }], nextCursor }`, 25 per page, newest first |
| GET | `/driver/notifications/unread-count` | — | `{ unread }` |
| POST | `/driver/notifications/read` | `{ ids: [up to 100] }` or `{ all: true }` | `{ updated }`; ids of anyone else are ignored |

Types: `PARCEL_ASSIGNED`, `PARCEL_REASSIGNED_AWAY`, `PARCEL_CANCELLED`, `INCIDENT_STATUS_CHANGED`. Entries carry parameters only; the app writes the sentence. No recipient data. Suspended drivers may read and mark as read.

### 13.5 Retention

`npm run incidents:purge` (daily): photos of reports older than `INCIDENT_RETENTION_DAYS` (default 365; empty or 0 keeps them) are deleted with their photo rows; the text stays and the history gets `PHOTOS_PURGED`. `npm run notifications:purge` (daily): notifications older than `DRIVER_NOTIFICATION_RETENTION_DAYS` (default 30) are deleted. Both are idempotent and print counts only.
