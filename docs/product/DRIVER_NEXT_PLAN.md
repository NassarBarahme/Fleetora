# Driver app — plan for the next three features

- **Status:** read-only plan, 2026-12-11 (`feature/driver-app-release-readiness`, Part B). **Nothing here is approved or built.** Every API shape below is a proposal; the open owner decisions are listed per feature.
- **Audience:** the product owner (decisions) and the backend and driver app developers (build order).
- **Sources read:** BUSINESS_RULES.md, PRD.md, DECISIONS.md, IMPLEMENTATION_PLAN.md, DRIVER_API_V1.md, DRIVER_APP_SECURITY.md, DESIGN_SYSTEM_MOBILE.md, DRIVER_BACKLOG.md, MASTER_PROJECT.md §33, and the code: `backend/src/prisma/contract.prisma`, `backend/src/modules/drivers/`, `backend/src/modules/parcels/parcel-operations.repository.ts`, `apps/driver_app/lib/`.
- **Rule for every branch below:** backend first, additive and backward compatible; then the app. Tests first; money and custody need rejection, permission, cross-company and concurrency cases (AGENTS.md).

## Feature 1 — Parcel custody handover and scanning

> **Built (backend), 2026-12-11, `feature/custody-backend` (OD-229..OD-232).** Owner decisions 1.1–1.6 are recorded as OD-229. Deviations from the proposal below, all from those decisions or to stay additive:
> - No handover entity, no task records and no new parcel status. Confirmed custody is the existing `custody = DRIVER` on a parcel assigned to the driver. The driver confirms by tracking number: `GET /driver/custody/pending`, `POST /driver/custody/confirm`, `POST /driver/custody/confirm-batch` (max 25), replacing the proposed `/driver/handovers` and `/driver/parcels/lookup` endpoints. The warehouse "offer" step is the assignment itself.
> - The result codes are those of the task (`CONFIRMED`, `ALREADY_CONFIRMED`, `NOT_FOUND_OR_NOT_YOURS`, `INVALID_NUMBER`, `NOT_READY`, plus `REVISION_CONFLICT`). There is no idempotency key: a replay is `ALREADY_CONFIRMED`.
> - The method goes in a new nullable `shipment_history.source`; the event is the existing `PHYSICAL_RECEIPT_CONFIRMED`.
> - Admin override: `POST /parcels/:id/custody-override`, COMPANY_ADMIN with a reason (decision 1.3). The staff `location` endpoint is **not** changed (open question, DRIVER_BACKLOG 41).
> - OD-116 is replaced only where a company turns on `requireCustodyBeforeStart` (decision 1.4, default off): then start-delivery returns 409 `CUSTODY_REQUIRED`.
> - Not built here: `GET /driver/custody` (the AM-02 box), discrepancy reports, obstacles (decision 1.6), driver-to-driver transfers (decision 1.5) and the scanner (decision 1.1). See DRIVER_BACKLOG 37–41.
>
> **Built (driver app), 2026-12-11, `feature/driver-app-custody` (OD-233).** The Tasks entry strip, Receive parcels (manual entry with the Luhn check, select all, batch confirmation, per-item results, retry), a `ScanSource` hook without a scanner, and the start-delivery handling (the `CUSTODY_REQUIRED` dialog, plus the notice when the company switch is on). Deviations from the screens proposed below: no "My parcels" (AM-02) screen, no handover source label (there is no handover entity), and confirmation goes through the batch endpoint. Layout: DESIGN_SYSTEM_MOBILE §16.

**User story.** As a driver, when a warehouse worker, a merchant or another driver hands me parcels, I confirm each one by scanning its label or typing its tracking number, so a parcel counts as mine only once I physically hold it.
As operations, I see who physically holds every parcel, and assignment alone never moves custody.

**References found.**

- Rules: BR-018 (physical receipt confirmed manually or by scan, with person and time; not by assignment alone), BR-020 (driver-to-driver handover; custody moves only when the receiving driver confirms), BR-028 (reassignment never moves custody automatically), BR-120 (task acceptance separate from custody), BR-121 (driver-added pickups, later), BR-122 (optional QR/barcode scan with manual selection, method recorded, duplicates prevented), AM-02 (driver parcel box of confirmed physical custody only), AM-03 (direct delivery after pickup), AM-04 (obstacles queue).
- PRD: FR-OP-03, FR-OP-04, FR-OP-06, FR-OP-07, FR-OP-10, FR-DR-01, FR-EX-02..FR-EX-04.
- Decisions: OD-03 (custody moves only on receiver confirmation; a scan alone is not a transfer), OD-09 (assignment is a task, not a status), OD-27 (10-digit tracking numbers with a Luhn check digit; manual entry validates Luhn with Fleetora's own AR/EN feedback; 3-3-4 display), OD-115 (Driver API v1 before Phase 5; Phase 5 replaces the internals behind the same contract), OD-116 (INTERIM: start-delivery counts as receipt; replaced by the Phase 5 handover), OD-118 (suspended drivers read-only), OD-38 (company headquarters read is for staff roles only; drivers are denied).
- **OD-37 does not say what the task described.** The task names "OD-37 admin fallback for field moves", but OD-37 in DECISIONS.md is the staff parcel-details primary-action table (presentation only). No decision for an admin fallback was found. The closest existing behavior is the staff `POST /parcels/:id/location` endpoint, which sets custody directly (`parcel-operations.repository.ts`, `location`). The Phase 5 exit criteria require that this stop ("no staff transition or location endpoint sets custody without receiver confirmation"). See decision 1.3.
- Phase: IMPLEMENTATION_PLAN Phase 5 "Custody, tasks and obstacles" (goal, rule IDs and exit criteria above) and Phase 6 "custody box, pickup receipt".

**What exists.**

- `Shipment.custody` (text, default `MERCHANT`; values used: `MERCHANT`, `WAREHOUSE`, `DRIVER`, `CUSTOMER`), and `ShipmentHistory.custody` on every history row.
- Driver: `POST /driver/parcels/:id/start-delivery` sets `DRIVER` custody (OD-116 interim). `delivered` sets `CUSTOMER`; `failed` leaves custody unchanged (DRIVER_API_V1 §4).
- Staff: `POST /parcels/:id/location` with `custody` (WAREHOUSE role limits) sets custody without a receiver confirmation.
- Merchant pickups: `PickupParcel.receipt` (`PENDING`, `RECEIVED`, `MISSING`, `DISCREPANT`, with `receivedBy` and `receivedAt`).
- Tracking numbers: the server generator with the Luhn digit (OD-27). Core `trackingNumberText`, app `parcel_number.dart` (display only; the app has no Luhn check).
- Not present: task records (assignment is still `workerId` plus status `ASSIGNED`), a handover record, a custody-box read, an obstacles queue, and any camera or scanning package in the app.

**Gaps.** Task records (OD-09). A handover entity: from, to, items, receiver confirmation, method `SCAN` or `MANUAL`, duplicate prevention. Driver endpoints to list and confirm handovers and read the box. A replacement for OD-116. The obstacle report and queue (AM-04). A Luhn check in the app. A scanning library, if one is approved.

**Proposed API additions** (additive; `/driver/tasks` and the v1 actions keep their contract):

| Endpoint | Purpose |
| --- | --- |
| `GET /driver/custody` | The driver's box: parcels confirmed in their custody (AM-02), same item shape as `/driver/tasks` |
| `GET /driver/handovers?status=PENDING` | Handovers offered to this driver (from warehouse, merchant pickup or another driver), with their parcels |
| `POST /driver/handovers/:id/confirm` `{ items: [{ parcelId, method: "SCAN" \| "MANUAL" }], idempotencyKey }` | The receiver confirms what they physically hold; custody moves for those items only, in one transaction; replay with the same key returns the same result |
| `POST /driver/handovers/:id/discrepancy` `{ parcelId, kind: "MISSING" \| "DAMAGED", note }` | The receiver reports an item they did not get |
| `GET /driver/parcels/lookup?trackingNumber=` | Resolve a scanned or typed number to a parcel in an open handover for this driver; 404 otherwise (no existence leak) |
| `POST /driver/parcels/:id/obstacles` `{ reason, note }` | AM-04 obstacle report (FR-EX-02) |

New error codes: `HANDOVER_NOT_FOUND`, `ITEM_NOT_IN_HANDOVER`, `ALREADY_CONFIRMED` (idempotent replay instead when the key matches), `INVALID_TRACKING_NUMBER` (Luhn).

**App screens** (DESIGN_SYSTEM_MOBILE.md §8, §13, ActionBar and ConfirmDialog patterns):

- "استلام الطرود" / "Receive parcels": the open handover with its parcels as cards. A field "رقم التتبع" accepts 10 digits with or without spaces, groups them 3-3-4 as typed, and checks Luhn on the device ("رقم التتبع غير صحيح، تحقّق من الأرقام" / "This tracking number is not valid. Check the digits."). A matched parcel gets a check badge. An optional "Scan" button appears only if decision 1.1 allows a scanner. The ActionBar's primary is "تأكيد استلام N طرود" / "Confirm receipt of N parcels", through ConfirmDialog.
- "عهدتي" / "My parcels" (the AM-02 box): a list like Tasks, read-only.
- The obstacle report: a reason sheet like the failed-delivery sheet.
- No headquarters or warehouse address is shown to the driver (OD-38). A handover names its source by label only ("المستودع" / "Warehouse", the merchant's name, the other driver's name).

**Security and privacy.**

- The server re-checks company, driver and handover for every item; the device's Luhn check is only for usability.
- Concurrency: two receivers or two taps are guarded by the parcel revision and a row lock, so only one confirmation wins.
- A scan decodes on the device; no camera image is stored or sent.
- Camera permission (if scanning is approved) is asked only when the driver taps Scan, never at start; it is not needed for manual entry.
- Handover data lives in memory like tasks (OD-161).
- Logs and error reports keep the OD-162 and OD-227 redaction: tracking numbers never reach a report.

**Test strategy.**

- Backend integration: receiver-only confirmation; sender cannot confirm; cross-company denied; a suspended driver gets 403 and an offboarded one is denied; a duplicate key replays; concurrent confirmations (one wins, the other gets 409 or the replay); reassignment never clears custody (FR-OP-10); start-delivery after the OD-116 replacement.
- App: Luhn and grouping unit tests (valid, one wrong digit, transposed digits, legacy `FL-`); manual entry widget tests in AR/EN, at 200% text and with TalkBack; the scan path behind a fake scanner; confirm-once.
- Manual test plan section.

**Effort: L.** Main risks:

- The Phase 5 migration from `ASSIGNED` and `workerId` to task records, without breaking the `/driver/tasks` contract (OD-115).
- Scanner package size, licence and Play services dependency.
- Changing start-delivery semantics for drivers in the field.

**Open owner decisions.**

1. **Scanning package.** Recommended default: manual entry with the Luhn check first, and no scanner in the first release; a scanner (a new runtime package plus camera permission) in its own later branch after a package review. If accepted: drivers type 10 digits at first, and the APK gains no camera code.
2. **Who confirms a warehouse → driver handover.** Recommended default: the warehouse worker offers the handover and the driver confirms (OD-03, receiver confirms). If accepted: two steps at the dock, and custody is exact.
3. **Admin fallback when the receiver cannot confirm** (phone dead, field move). Recommended default: COMPANY_ADMIN only, with a mandatory reason, recorded as an override in history and the audit log, and no OPERATIONS fallback; the staff `location` endpoint stops setting custody, as Phase 5 requires. If accepted: field moves without the driver's phone need an admin, and every override is visible.
4. **Replacing OD-116.** Recommended default: once handover ships for a company, start-delivery requires the parcel to already be in the driver's custody, switched on per company by a server flag. If accepted: drivers must receive before they start; companies can switch over one at a time.
5. **Driver-to-driver transfer (BR-020) timing.** Recommended default: the second branch pair, after warehouse and merchant handovers. If accepted: transfers between drivers still go through the warehouse until then.
6. **Obstacles (AM-04) in the same release.** Recommended default: yes for the driver report and the company queue; the merchant resolution follows with the merchant app. If accepted: the obstacle is visible to staff first.

**Branches in build order.**

1. `backend/phase5-task-records`: task model, additive migration, `/driver/tasks` internals behind the same contract.
2. `backend/custody-handover`: handover entity, staff "offer", the driver read, confirm and discrepancy endpoints, the admin override; the staff `location` endpoint no longer sets custody.
3. `app/driver-handover-manual`: Receive parcels with manual entry and Luhn, My parcels.
4. `backend/driver-obstacles` then `app/driver-obstacles`.
5. `app/driver-scan`: only after decision 1.
6. `backend/driver-transfer` then `app/driver-transfer` (BR-020).

## Feature 2 — Proof of delivery

> **Built (backend), 2026-12-11, `feature/pod-backend` (OD-235, OD-236).** Owner decisions 2.1–2.6 are recorded as OD-235. The policy is `NONE`, `RECIPIENT_NAME` or `PHOTO`; there are no OTP and no signature. Photos are stored on local encrypted disk behind a storage interface, not object storage, and need no signed links because only staff read them through an authenticated, audited endpoint. Drivers and merchants have no read. There is no relation field; `actualRecipient` is the plain `recipientName`. Retention is a purge command. The error codes are `PROOF_REQUIRED` and `PROOF_INVALID`, not `POD_REQUIRED`. The `ProofOfDelivery` table stays unused. Not built: the merchant read (BR-124 for merchants), the admin web, object storage and the scheduler (DRIVER_BACKLOG 43–47).
>
> **Built (driver app), 2026-12-11, `feature/driver-app-pod` (OD-237).** The proof screen before the COD dialog, the in-app camera (`camera` 0.12.2) with its permission states, on-device compression, upload with a manual retry, and "تم توثيق التسليم" on the details. Not built: the relation field and the signature pad. Layout: DESIGN_SYSTEM_MOBILE §17.

**User story.** As a driver, when I hand a parcel over, I record the proof my company requires, such as who actually received it, a photo or a signature, so a delivery can be checked later.
As a company or merchant, I can see that proof for my own parcels only, never through the public tracking link.

**References found.**

- Rules: BR-021 (POD configurable: manual, OTP, signature or photo by risk, independent from the money confirmation; recollected), BR-100 (alternative recipient by company policy and merchant agreement, with the actual recipient and POD documented), BR-124 (POD visible to the authorized company and to the merchant for its own parcels, with protected photos and signatures and temporary download links, never public), BR-075 (classified, size-limited, scanned attachments with temporary links and retention), BR-099 (inspection evidence), BR-123 (final POD needs the server), BR-073 (no automatic notifications to the customer).
- PRD: FR-OP-08 (POD methods per company, merchant or value policy; the actual recipient alternative must be recorded), FR-OP-09, FR-DR-06.
- Decisions: OD-04 (delivery and full COD confirmation are one driver action), **OD-146 (POD stays manual for now: driver confirmation plus attempt record, server time and actor; photo, signature and OTP deferred and to be revisited before any real-cash use)**, OD-117, OD-145, OD-147, OD-160 (the COD delivery dialog), OD-162 (no app data on disk except tokens), OD-163 (FLAG_SECURE).
- Phase: Phase 6 ("delivery with POD and COD", reuses `ProofOfDelivery`); Phase 7 for the cash side.

**What exists.**

- The "manual POD" of OD-146: `delivered` records an attempt with the server time and the driver as actor, plus the COD collection when there is one (DRIVER_API_V1 §3.3, §4).
- Table `ProofOfDelivery` (`shipmentId` unique, `photoUrl`, `signatureUrl`, `gpsLatitude`, `gpsLongitude`, `capturedAt`): declared in the schema but **used by no module** (only a Prisma accessor and the demo backdating seed).
- No file storage or attachment service exists in the backend. The app has no camera or signature package.

**Gaps:**

- A POD policy (which proof each parcel needs).
- The actual recipient (BR-100).
- File upload, storage, scanning and temporary links (BR-075, BR-124).
- Staff and merchant read endpoints.
- The app capture screens.

The `ProofOfDelivery` shape also lacks the actual recipient, the method, the actor and the company scope.

**Proposed API additions:**

| Endpoint or field | Purpose |
| --- | --- |
| `GET /driver/parcels/:id` adds `pod: { required: ["RECIPIENT_NAME" \| "PHOTO" \| "SIGNATURE"], alternativeRecipientAllowed }` | The server decides what is required; older apps ignore it |
| `POST /driver/parcels/:id/delivered` accepts optional `actualRecipient: { name, relation }` and `podId` | Manual POD plus the BR-100 recipient; refused with `POD_REQUIRED` only when the company's policy requires something not sent |
| `POST /driver/parcels/:id/pod` (multipart, one image, size and type limited) → `{ podId }` | Uploads a photo or signature before `delivered`; unused uploads expire |
| Staff `GET /parcels/:id/pod` and merchant `GET /merchant/parcels/:id/pod` | Metadata plus a short-lived signed URL (BR-124); never on public tracking |

OTP is not proposed: sending a code to the recipient is an automatic customer notification, which BR-073 rules out (see the inconsistencies section).

**App screens.**

- Step "إثبات التسليم" / "Proof of delivery" before the delivery confirmation, only when `pod.required` asks for it.
- Recipient name and relation fields: "المستلم" and "صلة القرابة" (relation, from a fixed list).
- Photo: an in-app camera view with retake.
- Signature: an in-app pad.
- The confirmation stays one action with COD (OD-04): the COD dialog lists the proof collected.
- States and errors follow §6 and §8.2.

**Security and privacy.**

- Photos and signatures are personal data. They are captured inside the app, so FLAG_SECURE also covers the preview and the system camera app is never used, which would save a copy in the gallery.
- They are held in memory or the app's cache only until upload, then deleted, and never written to shared storage.
- EXIF and location metadata are stripped before upload.
- On the server: stored encrypted, scoped to the company, read through temporary links only (BR-124), with a retention period to decide.
- No POD content in logs or error reports (OD-227 redaction).
- The GPS position at delivery is only recorded if the owner decides it (decision 2.5).

**Test strategy.**

- Backend: policy required or not; missing proof gives `POD_REQUIRED`; cross-company reads denied; merchant reads only its own parcels; signed links expire; size and type limits; one `delivered` with POD and COD stays atomic and idempotent.
- App: the step appears only when required; FLAG_SECURE stays on (existing test); no file is left in the cache after upload or cancel; TalkBack and 200% text.
- Manual test plan with a real phone camera.

**Effort:**

- **S** for the actual recipient and the manual POD policy.
- **L** for photo and signature: file storage, scanning, links and retention are new infrastructure.

Main risks: no storage service exists yet; personal-data retention; upload on a poor network (BR-123 requires the server, so there is no offline POD).

**Open owner decisions.**

1. **Which proof first.** Recommended default: the actual recipient name and relation (BR-100) now, photo next, signature after, no OTP. If accepted: proof stays text-only until storage exists, which OD-146 allows except for real cash.
2. **Policy level.** Recommended default: a company default, with a stricter merchant override, and a value threshold later. If accepted: one setting per company at first.
3. **File storage and retention.** Recommended default: S3-compatible object storage in the same region as the database, encrypted, with 180 days retention after delivery unless a dispute is open. If accepted: a new infrastructure item and cost, and a privacy-policy entry.
4. **Capture inside the app.** Recommended default: in-app camera and signature pad (new runtime packages, reviewed), never the system camera app. If accepted: no gallery copies, and a slightly larger APK.
5. **Location at delivery.** Recommended default: not recorded (data minimization); the existing latest point only while sharing. If accepted: the `gpsLatitude` and `gpsLongitude` columns stay unused.
6. **Before real cash.** Recommended default: photo POD required for COD parcels above a company threshold before `DRIVER_COD_DELIVERY_ENABLED` is turned on in production (OD-146, OD-147). If accepted: COD in production waits for the photo branch.

**Branches in build order.**

1. `backend/pod-policy-recipient`: policy field, `actualRecipient`, staff read.
2. `app/driver-pod-recipient`.
3. `backend/file-storage-attachments`: BR-075 storage, scanning and signed links.
4. `backend/pod-photo`.
5. `app/driver-pod-photo`.
6. Signature: backend, then app.

## Feature 3 — Notifications to the driver

**User story.** As a driver, I learn quickly when a parcel is assigned to me, taken away from me or cancelled, so I don't drive for a parcel that is no longer mine.
As a company, I don't want customer data leaving our system through a notification service.

**References found.**

- No BR covers driver notifications.
- MASTER_PROJECT.md §33 (line 1273) lists push and in-app as *potential* channels; it is conceptual, not a requirement (README authority order).
- BR-073: no automatic notifications to customers (not to drivers).
- BR-123 approves a **limited** offline mode with a sync queue for attempts and notes, with the server required for delivery, COD and custody. The "no offline queue" rule is the v1 decision (OD-117, OD-121, OD-161, DRIVER_BACKLOG 17), not BR-123.
- DRIVER_API_V1.md line 5: push notifications are not in v1. DRIVER_BACKLOG 8.
- Related decisions: BR-028 and BR-119 (reassignment), OD-118 (suspended or offboarded), OD-119 (one session per driver), OD-161 (offline derived from real requests; re-read on resume), OD-177 (app-config read on resume).

**What exists.**

- Table `Notification` (`type` enum `SHIPMENT_ASSIGNED`, `DELIVERY_UPDATED`, `NEW_TASK`, `DELIVERY_FAILED`, `AI_RECOMMENDATION`, `APPROVAL_REQUIRED`; `message`, `read`, `userId` or `workerId`): declared and **written by no module**.
- The app re-reads tasks on resume and when pulled. A reassigned parcel answers 404 `PARCEL_NOT_FOUND` and disappears from the list; a cancelled one leaves the open statuses.
- The location foreground service runs only while sharing is on.
- No push package, Firebase project or `google-services.json` exists.

**Gaps:**

- Writing notification rows on assign, reassign-away and cancel, in the same transaction as the change.
- A driver read and mark-read API.
- App UI for the inbox.
- A delivery channel while the app is closed.

**Two options compared.**

| | A. Push through a vendor (FCM) | B. In-app inbox, polling and local notifications |
| --- | --- | --- |
| Packages and setup | `firebase_messaging` (runtime), a Firebase project, `google-services.json`, server credentials as a secret | None for an inbox shown while the app is open. OS notifications with the app closed need `flutter_local_notifications` plus background work (`workmanager`, at least every 15 minutes): two runtime packages |
| Arrives with the app closed | Yes, in seconds | Only through background work: late (15+ minutes) and cut by battery savers |
| Privacy | A device token per driver is stored; Google sees the timing and the payload metadata; the payload must carry no names, phones or addresses (ids only, fetched after opening) | Nothing leaves our servers; no device id |
| Data safety and policy | Adds "device or other ids" and a third-party processor; privacy review; vendor terms | Unchanged |
| Cost | FCM is free, but adds an operational dependency (credential rotation, quota, outages) | Server load: one light `GET` per open app per minute (about 1,440 a day per active driver); can use `If-None-Match` |
| Fits BR-123 / OD-161 | Yes (nothing is queued; the push only says "re-read") | Yes |

**Recommendation.** Build B first as an inbox read on resume, every 60 s while the app is in the foreground, and on pull, with a badge on Tasks. Decide A separately once the in-app inbox shows real need. Do not add background polling.

**Proposed API additions:**

| Endpoint | Purpose |
| --- | --- |
| `GET /driver/notifications?cursor=&limit=` | The driver's own notifications, newest first, last 30 days; `{ items: [{ id, type: "TASK_ASSIGNED" \| "TASK_REASSIGNED_AWAY" \| "TASK_CANCELLED", parcelId?, trackingNumber?, at, read }], nextCursor, unread }` |
| `POST /driver/notifications/read` `{ ids }` or `{ before }` | Mark as read; idempotent |
| Push (option A only): `PUT /driver/devices/push-token` / `DELETE` on sign-out | Register or forget the token; one per session (OD-119) |

New `NotificationType` values are an additive enum migration. Rows are written by the assignment, reassignment and cancellation code paths in their transaction.

**App screens:**

- A bell in the Tasks app bar with an unread count, read as "3 إشعارات غير مقروءة" / "3 unread notifications".
- An inbox list: "أُسند إليك طرد" / "New parcel assigned", "أُعيد إسناد طرد" / "A parcel was reassigned", "أُلغي طرد" / "A parcel was cancelled", with the tracking number for assigned parcels only.
- Tapping an assigned notification opens Task details; a reassigned or cancelled one shows a read-only notice.
- States follow §6.

**Security and privacy.**

- Notifications are scoped to the signed-in driver and company.
- A reassigned-away entry carries no recipient data, because the driver is no longer authorized for that parcel (DRIVER_API_V1 §3.2).
- Kept in memory on the device and dropped on sign-out (OD-161).
- Push payloads, if chosen, carry ids only.
- Nothing is logged with personal data (OD-162).
- Rows are removed after 30 days.

**Test strategy.**

- Backend integration: a row is written per event in the same transaction (rollback leaves none); only the driver's own rows are visible; cross-company denied; suspended drivers can read (OD-118) and offboarded drivers are denied; mark-read is idempotent; retention.
- App: polling only in the foreground (lifecycle tests, like the OD-165 resume tests); badge count; TalkBack; leak test for the timer.

**Effort:**

- **M** for option B.
- **+M** for option A (vendor setup, token lifecycle, privacy review).

Main risks: battery and request volume if polling is misused; the user expecting closed-app alerts that option B cannot give.

**Open owner decisions.**

1. **Channel.** Recommended default: option B (in-app inbox, foreground polling) now; decide push later. If accepted: drivers see changes within about a minute while the app is open, and on next open otherwise.
2. **Events.** Recommended default: assigned, reassigned away, cancelled. If accepted: no notifications for COD flag or app-config changes, which keep their current screens.
3. **Polling interval.** Recommended default: 60 s in the foreground, plus on resume and on pull. If accepted: at most about 60 requests per driver per hour while the app is open.
4. **Retention.** Recommended default: 30 days, then deleted. If accepted: older notifications are gone; history stays in History.
5. **Tracking number in the text.** Recommended default: yes for assigned (the driver is authorized), no for reassigned-away or cancelled. If accepted: no data about parcels the driver no longer holds.
6. **Push vendor (only if option A later).** Recommended default: FCM with id-only payloads after a privacy review. If accepted: a Firebase project, a server secret and new Data safety answers.

**Branches in build order.**

1. `backend/driver-notifications-inbox`: enum values, writes in the assignment, reassignment and cancellation paths, read and mark-read API.
2. `app/driver-notifications-inbox`.
3. Push only after decision 3.6: `backend/driver-push-tokens`, then `app/driver-push`.

## Cross-feature order and blockers

**Recommended order:**

1. Notifications (option B). It is small, independent, and makes reassignment safer at once.
2. Custody handover. This is Phase 5; it replaces OD-116 and unblocks Phase 7.
3. Proof of delivery: the recipient part can run in parallel with 2; photo and signature come after storage.

**What blocks each feature:**

- **Custody handover:** Phase 5 task records (OD-09) and the migration plan; decisions 1.1 to 1.4; the OD-37 / admin-fallback question above.
- **Proof of delivery:** the file storage and retention decision (2.3); BR-073 versus OTP; OD-146 must be revisited before real cash. **Phase 7 cash controls** (maker-checker OD-12 and OD-157, driver cash balance OD-05) and the photo POD (2.6) come before `DRIVER_COD_DELIVERY_ENABLED` is turned on in production (OD-147).
- **Notifications:** decision 3.1; push additionally needs a vendor decision, a Firebase project, a server secret and a privacy review.
- **All three:** the release prerequisites in [DRIVER_APP_RELEASE.md](DRIVER_APP_RELEASE.md) §11 before any store release.

## Things that look inconsistent in the existing docs

Listed, not fixed.

1. `docs/product/DECISIONS.md` lines 209–214 and 265–270: **OD-144 to OD-149 are each used twice**, for the owner's COD decisions and for Ibrahim's platform defaults. Any reference such as "OD-147" is ambiguous; the doc does not say which one later docs mean.
2. `docs/product/README.md` line 15: "Owner decisions OD-01..OD-136". The file now runs to OD-228.
3. `docs/product/README.md` lines 6–17: the file table omits DRIVER_API_V1.md, DRIVER_APP_SECURITY.md, DRIVER_APP_TEST_PLAN.md, DRIVER_BACKLOG.md, SHARED_PACKAGE.md, DESIGN_SYSTEM.md and DRIVER_APP_RELEASE.md.
4. `docs/product/README.md` lines 10 and 24 say AM-01..AM-05. `docs/product/PRD.md` line 12 says "AM-01 through AM-04", and `docs/product/BUSINESS_RULES.md` line 3 says the inventory includes "AM-01–AM-04" while AM-05 is at line 2078.
5. `docs/product/BUSINESS_RULES.md` line 3: BR-001–BR-093 are "intentionally left unfilled". They now carry the owner-confirmed recollected meanings (README "BR-001..BR-093").
6. `docs/product/IMPLEMENTATION_PLAN.md` line 4: "DECISIONS.md (OD-01..OD-13)".
7. `docs/product/IMPLEMENTATION_PLAN.md` line 59: Phase 6 "Reuses `apps/merchant_app` networking/auth/localization patterns". The driver app uses `packages/fleetora_core` (OD-122). Line 62: the exit criterion "offline queue replays idempotently" against the v1 no-queue decision (OD-161, DRIVER_BACKLOG 17).
8. `docs/product/DRIVER_API_V1.md` line 4: "PR-4 on `feature/driver-api-location` (available on `main` once merged)" and "Sections marked Planned (PR-n)…". §3.4 (line 95) is marked Available, and no section is Planned any more.
9. `apps/driver_app/README.md` line 5 "Status: skeleton", line 18 "two placeholder tabs: Tasks and Profile", line 22 "`GET /driver/tasks` is planned (PR-2) and does not exist yet". All are out of date (three tabs, every v1 and v1.1 endpoint is live). It also does not mention flavors yet.
10. `docs/product/BUSINESS_RULES.md` line 316: BR-021 "Related rules: Not independently verified", while BR-122 (line 1803), BR-123 (line 1817) and BR-124 (line 1831) list BR-021 as related.
11. `docs/product/BUSINESS_RULES.md` line 1091 (BR-073, no automatic customer notifications) against `docs/product/PRD.md` line 134 (FR-OP-08 lists OTP as a POD method): an OTP must be sent to the customer automatically. Needs an owner ruling before any OTP work.
12. `docs/product/MASTER_PROJECT.md` line 1282 ("Initial MVP can focus on: Push, In-app") against `docs/product/DRIVER_API_V1.md` line 5 (push not in v1). The master document is conceptual; the contract wins, but the master text reads like a plan.
13. `docs/product/DRIVER_BACKLOG.md` line 32 (item 26): "SHARED_PACKAGE.md now states core 0.7.0". It is 0.9.0 after this branch; the closed item reads as current.
14. Task wording against DECISIONS.md: the request for this plan named "OD-37 admin fallback for field moves" and "OD-38 the driver never sees HQ details". OD-37 is the parcel-details primary-action table. OD-38 is about staff reading headquarters (drivers are denied, which matches the second half). The plan uses the DECISIONS.md text.
15. The request named BR-123 as "no offline queue". BR-123 (line 1822) approves a *limited* offline queue for attempts and notes; the no-queue behavior is the v1 decision (OD-117, OD-121, OD-161).
