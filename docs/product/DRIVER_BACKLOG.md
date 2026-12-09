# Driver backlog — deferred items

- **Status:** deferred, not scheduled. Each item needs its own task and, where marked, an owner decision before work starts.
- **Created:** 2026-12-09 with the driver app actions + location branch (`feature/driver-app-actions`).

| # | Item | Where | Notes |
| --- | --- | --- | --- |
| 1 | Staff can mark a COD parcel DELIVERED without collecting | `POST /parcels/:id/transition`, `POST /parcels/:id/attempts` (staff) | Known since Driver API PR-3 (TRACEABILITY, PR-3 section). Driver actions refuse it (OD-117, `COD_REQUIRED`); the staff path does not. Needs an owner decision tied to OD-04. |
| 2 | OD-23 maps must hide country and state names | `packages/fleetora_core` map widgets (`PinPreview`, pin picker) | The core map styles still show them. Core change: CHANGELOG + version bump + tests. |
| 3 | One driver location point costs 24 queries | `backend/src/modules/fleet/driver-telemetry.service.ts`, `driver-identity.verifier.ts` | Proposal to reach about 13 without an identity cache: drop the verifier call before the transaction (the guard already validated the token), make the locked identity re-check one joined query, and write the point with one `UPDATE … RETURNING`. No cache: a cached identity would let a revoked or suspended account pass until it expires. |
| 4 | The runbook should mention OD-139 | `docs/live-fleet-tracking.runbook.txt` | Suspend, offboard and revoke end sharing and clear the latest point. |
| 5 | `company-details` integration test sometimes fails with the other specs | `backend/test/company-details.auth-integration.spec.ts` › "BR-049 an unavailable plan aggregate …" | Reads platform-wide analytics, so rows left by other specs can change the result. Passed alone and on rerun. |
| 6 | `ConnectionBanner` is not wired in the driver app | `apps/driver_app` | The core widget exists (OD-129); the app shows no connection/sync banner yet. |
| 7 | `docker compose build` is not run locally | CI `docker` job | Local verification skips it; CI runs it. |
| 8 | Phase 6 driver items not covered | — | Custody handover screens, proof of delivery, offline queue (FR-DR-06), push notifications, COD collection (OD-04). Out of v1 (OD-117, OD-121). |
| 9 | ISO timestamp strings compared as text (OD-152 bug class) | `frontend/features/companies/company-timeline-model.ts:21` (company History timeline sort), `frontend/features/plans/subscription-view.ts:25` (`lastPayment`) | Text comparison is wrong when fractions differ in length ("…00Z" sorts after "…00.003Z"). Fix: compare parsed instants (`Date.parse` / `Temporal.Instant.compare`). The backend `company-history.ts` sort was fixed with OD-152. |
| 10 | Company status history can theoretically tie within the same millisecond | `company_access_events` (OD-76 history) | Accepted for now (OD-152). If it matters, add an insertion-order sequence column under a separate decision. |
