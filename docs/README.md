# Fleetora documentation map

One source of truth per topic. If a document is not listed here as the source, do not use it for requirements.

| Topic | Where | Notes |
| --- | --- | --- |
| Agent / contributor rules | [/AGENTS.md](../AGENTS.md) | The only place for product rules for agents. Area files ([backend/AGENTS.md](../backend/AGENTS.md), [frontend/AGENTS.md](../frontend/AGENTS.md)) hold technical rules only. |
| Product requirements (only source) | [docs/product/](product/README.md) | Start with its README: authority order, PRD, business rules, master project. |
| Owner decisions | [docs/product/DECISIONS.md](product/DECISIONS.md) | Owner-approved decisions. |
| Implementation plan | [docs/product/IMPLEMENTATION_PLAN.md](product/IMPLEMENTATION_PLAN.md) | Ordered phases, exit criteria. |
| Traceability | [docs/product/TRACEABILITY.md](product/TRACEABILITY.md) | Rule / FR → status, code, test. Update for every rule implemented. |
| Repository audit | [docs/product/RECONCILIATION.md](product/RECONCILIATION.md) | Phase 0: code vs. baseline. |
| Engineering workflow | [docs/CODEX_WORKFLOW.md](CODEX_WORKFLOW.md) | How agents work and verify. |
| Backend engineering | [backend/ENGINEERING_STANDARD.md](../backend/ENGINEERING_STANDARD.md), [backend/prisma-8.md](../backend/prisma-8.md) | Backend standard; Prisma workflow. |
| Security gates | [docs/PHASE6B_SECURITY_CHECKLIST.md](PHASE6B_SECURITY_CHECKLIST.md) | Tenant/security checklist for new features. |
| Shared Dart package (OD-122) | [docs/product/SHARED_PACKAGE.md](product/SHARED_PACKAGE.md) | What belongs in `packages/fleetora_core`, shared items, change rules, backend contracts, consumers. |
| Design (UI-00 / OD-22 / OD-21) | [docs/product/DESIGN_SYSTEM.md](product/DESIGN_SYSTEM.md) | Single binding design law: tokens, components, copy, RTL, dates and accessibility. |
| Mobile design (OD-125..OD-135) | [docs/product/DESIGN_SYSTEM_MOBILE.md](product/DESIGN_SYSTEM_MOBILE.md) | Flutter-only patterns; every value comes from DESIGN_SYSTEM.md. |
| Runbooks | [docs/live-fleet-tracking.runbook.txt](live-fleet-tracking.runbook.txt), [backend/deployment/](../backend/deployment/) | Operational procedures. |
| App setup | [frontend/README.md](../frontend/README.md), [backend/README.md](../backend/README.md), [apps/merchant_app/README.md](../apps/merchant_app/README.md) | Local development. |
| Archive | [docs/archive/](archive/) | Superseded. Do not use. |

## Local dev

Start Docker Desktop in Linux-container mode first. Copy the root `.env.example` to `.env` and replace its secret placeholders. Run these commands from the repository root (or double-click the batch files):

| Command | Result |
| --- | --- |
| `start-fleetora.bat` | Start local PostgreSQL, apply local migrations, start the API and web app, then open `http://localhost:3000` once ready. |
| `start-fleetora.bat neon` | Start only the API and web app, using `DATABASE_URL` from `backend/.env`. Does not start PostgreSQL or run migrations against Neon. |
| `stop-fleetora.bat` | Stop the Compose stack and keep the database volume and local data. |

The local stack sets `DRIVER_COD_DELIVERY_ENABLED=true`, so a driver can deliver a COD parcel with the exact cash amount (DRIVER_API_V1 §3.3, OD-147). It is false by default in code, `backend/.env.example` and `docker-compose.neon.yml`; enabling it in production is an explicit owner decision tied to the Phase 7 cash controls. The local stack also sets `STAFF_COD_DELIVERY_ENFORCED=true`: staff can mark a parcel with an amount to collect DELIVERED only as COMPANY_ADMIN together with the collection (OD-156). It is false by default in code, `backend/.env.example` and `docker-compose.neon.yml`; enable it in production only after the web dialog is live (backend with the flag off, then the UI, then the flag).

Starts rebuild missing or changed images automatically; append `rebuild` to force it. Stop the stack before changing database modes. Ports 3000 and 3001 must be free. Local mail is captured in Mailpit at `http://127.0.0.1:8025` and is never forwarded to recipients. Neon mode does not start local PostgreSQL or Mailpit, and its migrations remain an explicit operator action.

For the first local platform administrator, run `docker compose exec backend npm run platform:bootstrap -- --email owner@example.com`, then accept the invitation in Mailpit. After activation, run `docker compose exec -e DEV_SEED_PASSWORD backend npm run dev:seed -- --as owner@example.com` with `DEV_SEED_PASSWORD` set in the calling shell (6+ characters, including an uppercase letter). Seeding is local-only, requires an active platform SUPER_ADMIN, and is safe to rerun; it creates DEMO-Company, including an activated driver and an active merchant without parcels. It does not send invitations by email.

For host-side tests, install dependencies with `npm ci` in each application. On Windows Node 24, use **24.20.0 or later**: earlier 24.x versions have the [upstream teardown assertion bug](https://github.com/nodejs/node/pull/61999). Frontend test commands reject affected versions. From `backend`, use `npm test`: its launcher canonicalizes the filesystem path before starting Vitest, so both `C:\Projects\Fleetora` and `c:\Projects\Fleetora` work. The regression check is `node --test test/windows-path.test.cjs`; avoid bypassing the launcher with a direct Vitest command from a lowercase drive.

From `frontend`, `npm run test:actions` runs without a server; `npm run test:isolated -- --output <new-directory>` copies the app, uses an owned test server on port 3100 and API fixtures on 3101, runs actions/browser/harness tests, stops its own server and retains logs plus a JSON report. Both ports must be free. This runner uses mocked APIs and checksum-pinned Inter/Noto Sans Arabic font fixtures served over loopback; it does not use the local stack, Neon or Google Fonts. To run production builds without replacing a running app's output, use `npm run build:isolated` in each application. Agents must keep the project's server-start restrictions unless the task explicitly authorizes the isolated runner.
