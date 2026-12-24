# CODEBUDDY.md

This file provides guidance to CodeBuddy Code when working with code in this repository.

## Project overview

ERP/WMS for CK-CNC: a warehouse + manufacturing management system (Vietnamese UI).
Frontend is a React 19 + TypeScript SPA (Vite). Backend is Supabase (PostgreSQL +
Edge Functions in Deno). A separate Python FastAPI service (`backend_ai/`) provides
OCR. `ARCHITECTURE.md` is the authoritative deep-dive — read it for DB schema, RPC
inventory, and security model.

## Commands

Package manager is **pnpm** (do not switch to npm/yarn).

```bash
pnpm i                # install deps
pnpm run dev          # Vite dev server (port 3000, host: true, strictPort: false → may jump ports)
pnpm run build        # production build (also serves as the type/build check — no separate typecheck script)
pnpm run preview      # preview built dist (port 3001)
pnpm run test:stock:mock   # only automated test: node --test on stock-movement mock flow
```

There is no `lint` script in package.json despite `eslint.config.js` existing.
Run lint ad-hoc with: `pnpm exec eslint .` (expect ~20 pre-existing warnings).

Supabase backend (requires Supabase CLI v3.5+):
```bash
supabase functions deploy erp-api --project-ref oxolhlkfezihtvtyjyxf
supabase functions deploy employee-login --project-ref oxolhlkfezihtvtyjyxf
supabase migration list --remote          # verify which migrations are live
supabase db push                           # apply pending local migrations to remote
```

Python OCR service (`backend_ai/`):
```bash
cd backend_ai && python run.py    # uvicorn on 0.0.0.0:8002, reload
```

## Architecture

### Request/data flow (critical to understand)

All warehouse writes go through a single chokepoint — the client never touches
tables directly with the service role key:

```
Browser → fetch(`${SUPABASE_URL}/functions/v1/erp-api?path=<route>`)
         Authorization: Bearer <JWT>, apikey: <anon>, x-client-msnv
   → Edge Function erp-api (Deno): JWT verify, maintenance guard, CORS
   → PostgREST /rpc/<function> using ERP_SERVICE_ROLE_KEY (bypasses RLS)
   → PostgreSQL: SECURITY DEFINER RPCs + triggers (audit, negative-stock guard)
```

- `erp-api` dispatches by **query param `?path=`**, not real URL paths (Supabase
  gateway always hits `/functions/v1/erp-api`).
- The client holds only the anon/publishable key. The service role key lives only
  in the Edge Function via the `ERP_SERVICE_ROLE_KEY` secret.
- Production Plan reads/writes are an **exception**: they go through the Supabase
  client directly (`src/api/productionPlan.ts`), not through `erp-api`.

### Auth model (NOT localStorage)

The `.github/copilot-instructions.md` describes a localStorage-based pseudo-backend.
**That is outdated.** The app now uses employee-based SSO:
- `employee-login` Edge Function validates MSNV + password (bcrypt) and issues a
  JWT signed with `EMPLOYEE_AUTH_SECRET`.
- `erp-api` verifies the JWT to extract `msnv`/`role` and sets the `x-client-msnv`
  header on RPC calls (so "who posted" is authenticated, separate from "who created").
- Some legacy localStorage still exists (`src/lib/localStorage.ts`, report storage)
  but user/permission management is Supabase-backed.

### Super admin

MSNV `1118` is the protected root admin — defined once in `src/lib/authRoles.ts`
(`SUPER_ADMIN_MSNV`, `isSuperAdmin`, `isProtectedAdmin`). DB trigger 039 enforces
that only this MSNV can delete sensitive records. Do not remove or rename it; do
not hardcode `1118` elsewhere — use the helpers in `authRoles.ts`.

### RBAC

- Permission flags: `src/lib/permissions.ts` (`PermissionFlag { view, add, edit,
  delete, approve, export }`, `PERMISSION_KEYS`, groups/labels).
- Service: `src/services/permissionService.ts`. Hook: `src/hooks/usePermission.ts`.
- Route guard: `src/shared/layout/ProtectedRoute.tsx` (`requiredRole` /
  `requiredModule`). Role hierarchy: Admin > manager (Duyệt) > User.
- Context: `src/contexts/AuthContext.tsx` (`hasPermission`).

### Frontend structure

- Entry: `src/main.tsx` → `src/App.tsx` (routes + providers: QueryClient,
  TooltipProvider, AuthProvider, ErpBootstrap). All pages are `React.lazy` +
  `Suspense`.
- Route map: `src/modules/erp/routes.ts` (canonical path constants + nav metadata).
- Feature modules under `src/modules/{warehouse,manufacturing,reports,master-data,system,account}`.
- UI primitives: `src/components/ui/*` (shadcn/ui + radix). Import as
  `@/components/ui/...`. Use these instead of recreating components.
- Path alias: `@` → `./src` (configured in `tsconfig.json` and `vite.config.ts`).
- HTTP client to backend: `src/lib/backendApi.ts` (`requestBackend`) — wraps
  Supabase session + anon key, calls Edge Function.
- API layer: `src/api/*.ts` (one file per domain: stockDocument, stockLedger,
  inventoryCount, productionPlan, valuation, reports, …).
- State: Zustand (`src/store/authStore.ts`). Data fetching: TanStack Query v5.
- i18n: react-i18next (vi/en) — `src/i18n/`.

### Data integrity (do not bypass)

- **Atomic posting**: `post_stock_document_atomic` (RPC 045) posts an entire stock
  document in one transaction; any line failure rolls back the whole thing. Always
  use this, never post lines individually in application code.
- **Negative-stock guard**: trigger 041 blocks any ledger entry that would make
  stock < 0. Do not try to pre-validate in the client instead of relying on this.
- **Cancellation = reversal**: `cancel_stock_document` (043/044) generates
  reversing ledger entries — it never deletes data. Preserve this.
- **Audit**: triggers 014 (generic audit_logs) and 040 (actor+device on
  stock_ledger) are mandatory; `x-client-msnv` must always be set by `erp-api`.
- **Idempotency**: posting guards on `posted_at`/`status='posted'`/existing ledger
  entries — repeated post calls must not create duplicate ledger rows.

### Production Plan Pro specifics

- SSOT: only `qtyCompleted` is entered; `Remaining` and `%` are derived
  (`normalizePlanQuantities`). Auto Progress (`autoProgress` flag) computes `%` from
  elapsed vs total working days (skips Sundays + machine downtime), frozen for
  `Hold` jobs, recomputed in View layer and only persisted on Save.
- Setup time: `setupHours` is additive (`totalHours = setupHours + qty × time/pc`),
  read-only, not double-counted in scheduling functions.
- Finite-capacity finish date: editing `qtyCompleted` recalculates `finishDate`
  from remaining hours (`handleInlineUpdate` / `handleSaveSubmit` in
  `ProductionPlan.tsx`). Decreasing qty → finish date pushed later.
- Column mapping `planToDb` / `rowToPlan` in `src/api/productionPlan.ts` is the
  single mapping point — update both sides together when adding columns.

### Migrations

- `supabase/migrations/` — numbered `NNN_<name>.sql`, currently through **054**
  (ARCHITECTURE.md only documents through 049; treat the file listing as current).
- Write RPCs as `SECURITY DEFINER`, REVOKE from `PUBLIC/anon/authenticated`, GRANT
  to `service_role` only (pattern established in 025/030/031/033/037/038/045).
- Rollbacks live in `supabase/rollback/` mirroring migration numbers.

## Environment / secrets

Frontend `.env` (Vite, `VITE_` prefix):
- `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (see `.env.example`).

Edge Function secrets (Supabase dashboard/CLI, never in client):
`ERP_SERVICE_ROLE_KEY`, `EMPLOYEE_AUTH_SECRET`, `SUPABASE_PUBLISHABLE_KEYS`,
`ALLOWED_ORIGINS`, `MAINTENANCE_MODE`. Key helper:
`supabase/functions/_shared/supabaseKeys.ts`.

`vite.config.ts` also reads `SUPABASE_URL` / `SUPABASE_ANON_KEY` / legacy
`NEXT_PUBLIC_*` names and injects them as `__SUPABASE_URL__` / `__SUPABASE_PUBLIC_KEY__`
via `define` — this is the fallback that prevents white-screen when env vars are
missing. Do not remove those `define` entries or the `import.meta.env ?? __x__`
pattern in `src/supabase.ts`.

## Conventions

- Vietnamese is the UI language; user-facing strings should be Vietnamese (or i18n
  keys). Code/comments are commonly Vietnamese or English.
- When adding a new protected page, follow the lazy-import + `ProtectedRoute`
  pattern in `src/App.tsx` and add the route constant to `src/modules/erp/routes.ts`.
- When adding a new DB column to a table that has a frontend API mapping, update
  the mapping in both directions (`planToDb`/`rowToPlan` for production plans;
  equivalent camelCase↔snake_case pairs elsewhere).
- Excel export uses batched fetch of 1000 (`src/utils/exportToExcel.ts`,
  `EXCEL_EXPORT_BATCH_SIZE = 1000`) with an `onProgress` callback — reuse this for
  large exports rather than loading everything client-side.
- shadcn/ui components config: `components.json`.

## Known gotchas

- Vite `strictPort: false` means the dev port can jump (3000→3001→3003). CORS
  allowlist + `isDevOrigin` handles this; do not assume port 3000 in hardcoded URLs.
- `erp-api/index.ts` has ~6 pre-existing TS errors from Deno types / `npm:bcryptjs`
  — these are not introduced by changes and do not block `vite build`.
- Migrations 046–054 are the latest; verify `supabase migration list --remote`
  before assuming remote state.
- `_archive/`, `dist/`, `dist-preview/`, `benchmark_results/`, and the various
  `*.bak*` / `*_old.txt` / `code_dump.txt` / `tsc*.txt` files at repo root are
  scratch/legacy — do not treat them as authoritative.
