# Phase 7.1 — Compatibility and Security Remediation

Date: 2026-12-22  
Scope: local source/dependency work only. No production deployment, server configuration, DNS, production database, or original upload changes were made.

## Result

The app is migrated locally from Next.js 15.5.31 to patched Next.js 16.5.3. It builds and runs on Node 22.24.0 and Node 24.19.0. All three isolated Phase 6 smoke suites pass after the migration. Both full and production-only npm audits report zero vulnerabilities.

Production readiness remains **BLOCKED**. The verified production PostgreSQL server is 13.23 (end of support), no Noreh production database or Passenger application exists, and the cPanel account has a 2 GiB quota. Node 22.24.0 is available and the app passes local Node 22 runtime checks, but Node 22 reaches EOL on 2027-04-30. Its local Windows runtime result does not verify Linux Sharp installation, cPanel Passenger behavior, or the production environment.

The working tree’s prior Phase 6 changes were preserved. A pre-remediation backup is at [phase71-backup-20261222-211517](</C:/Users/webhelp/Downloads/Noreh Fashion/NorehFashion-main/phase71-backup-20261222-211517/>). It contains a Git patch, copies of the changed source and lockfiles, hashes, status, and baseline audit/version notes. It contains no environment files or credentials.

## Baseline captured

Before the migration, the workspace used Next 15.5.31, React/React DOM 18.2.0, TypeScript 5.2.2, ESLint 8.57.1, `eslint-config-next` 15.5.28, and `@next/swc-wasm-nodejs` 15.5.28. The full audit had eight advisories (seven moderate, one critical); `npm audit --omit=dev` had zero. Exact dependency paths and advisory families are in the backup’s `baseline-dependencies.md`.

## Migration and targeted changes

- Updated Next.js, `eslint-config-next`, and the direct SWC WASM package to 16.5.3.
- Kept React and React DOM at 18.2.0. Next 16 supports React 18.2, but marks React 18 deprecated and will require React 19 in Next 17. An attempted React 19 install showed peer-range conflicts in existing UI packages (`cmdk`, `input-otp`, `next-themes`, `react-day-picker`, Recharts, and older Radix transitive packages). Keeping React 18 avoids overriding those declared peer ranges or expanding this into a component-library migration.
- Updated React type packages to 18.3.27/18.3.7, Node types to 22.20.8, and TypeScript to 5.9.3.
- Updated ESLint to 10.17.0 and replaced the legacy `.eslintrc.json` setup and removed `next lint` with ESLint’s flat config and CLI. `next.config.js` no longer contains the removed `eslint` option. `tsconfig.json` contains Next 16’s required automatic JSX runtime and development type include.
- Added only fixed transitive overrides: `cross-spawn` 7.1.1 and `semver` 6.3.2 under `eslint-plugin-import` and `eslint-plugin-react`. No force audit fix was used.
- Kept `@netlify/plugin-nextjs` because `netlify.toml` explicitly configures it as a build plugin. Its purpose is still active for Netlify deployments, even though the planned cPanel target does not use it.
- Escaped three existing apostrophes flagged by the upgraded lint rules. Added Next’s documented Turbopack tracing ignore at the dynamic upload file read; the successful Next 16 builds no longer reported whole-project upload tracing.
- Downgraded the new `react-hooks/set-state-in-effect` lint rule to warnings with an explanation. Existing cart/search hydration and UI synchronization effects remain visible in lint output for a later focused refactor.

No database schema, shared rate-limit infrastructure, or production environment setting was added.

## Verification

| Check | Result |
|---|---|
| `npm.cmd audit` | **PASS** — zero vulnerabilities |
| `npm.cmd audit --omit=dev` | **PASS** — zero vulnerabilities |
| `npm.cmd run typecheck` | **PASS** |
| `npm.cmd run lint` | **PASS** — zero errors, 11 warnings (existing state-in-effect, image, and navigation warnings) |
| `npm.cmd run build` on Node 24.19.0 | **PASS** — Next 16.5.3 / Turbopack |
| TypeScript plus optimized production build on isolated Node 22.24.0 | **PASS** |
| Node 22.24.0 Next production server on `127.0.0.1:3101` | **PASS** — homepage/API/product detail returned 200; unauthenticated admin overview returned 401 |
| `scripts/smoke-upload.mjs` under Node 22.24.0 | **PASS** |
| `scripts/smoke-integration.mjs` under Node 22.24.0 | **PASS** |
| `scripts/smoke-admin-ui.mjs` under Node 22.24.0 | **PASS** |

The smoke process bound only to `127.0.0.1:3101`. The smoke database ended at 20 products, zero orders, with the seed marker complete. The isolated upload directory was empty after cleanup. SMTP capture listeners closed. `ALLOW_DESTRUCTIVE_SMOKE` was restored to `NO`, and `.env.smoke.local` remains Git-ignored. The original `.env.local` SHA-256 remains `A00EE66FDD0DF1FF9E1C5F50300EA49372A8AFE6CC2A17176035039B0949F470`.

The Passenger custom entry `app.js` also started successfully on Node 22.24.0, but its normal `server.listen(port)` binds wildcard interfaces. That temporary process was stopped before any request; isolated runtime and regression checks used `next start --hostname 127.0.0.1`. No other process was stopped.

## Local source-of-truth inventory

The machine-local database configured in `.env.local` was inspected only inside a PostgreSQL `BEGIN READ ONLY` transaction. The connection was to PostgreSQL 17.11 on loopback, database `noreh`, role/owner `noreh`; this is not the verified production PG13.23 server.

The complete product catalog, image references and SHA-256 hashes, duplicate checks, and bundled-seed comparison are in [PHASE71_CATALOG_INVENTORY.json](</C:/Users/webhelp/Downloads/Noreh Fashion/NorehFashion-main/PHASE71_CATALOG_INVENTORY.json>). Summary:

- 20 products and 20 unique IDs; no duplicate IDs, slugs, or SKUs.
- All 20 referenced product images resolve locally; no missing or invalid image paths.
- Two files exist under `.data/uploads`. One is referenced by a product and one is unreferenced. Both have the same SHA-256. They were not changed or deleted; legitimacy of the unreferenced file is **NOT VERIFIED**.
- Compared with the 20 bundled seed products, the DB has one seed-only slug, one DB-only slug, and one stock difference (DB 9 vs seed 10 for `embroidered-lawn-suit-beige-navy`). The DB catalog is not approved as the production source.
- One local pending order exists. No customer fields were read into the inventory. Its non-personal markers did not identify it as a test order, so it is recorded as **unclassified**, and must not be migrated until an authorized owner classifies it.

## Security review

- Admin cookie: signed HMAC, HttpOnly, Secure in production, SameSite Strict, eight-hour expiry. Admin password/session-secret minimum lengths are enforced. All reviewed admin data-write/read endpoints check the signed session; unauthenticated API verification returned 401.
- Login throttling: currently an in-memory map, so counts are per process and reset on restart. The forwarded-client-IP interpretation also depends on the host proxy’s trust behavior. This does not provide reliable protection across Passenger workers.
- Recommended practical protection: put a shared edge/host rate rule in front of `POST /api/admin/login` (start at the existing 8 attempts per 15 minutes per verified client IP, then block/challenge for 15 minutes). If Cloudflare is already the trusted proxy, use its rate-limiting/WAF rule; otherwise have the host operator implement a shared upstream rule. Ensure requests cannot bypass the trusted proxy and spoof `X-Forwarded-For`. Adding Redis or a database-backed limiter would require separate infrastructure/schema approval and was not done.
- Checkout validates request shape, price, variants, stock, and totals server-side; a PostgreSQL transaction locks products and an advisory lock serializes idempotency-key retries. Integration tests passed exactly-once order/notification and stock-restoration checks.
- Uploads enforce request/file limits, MIME and decoded format checks, pixel bounds, Sharp decode/re-encode, random WebP names, and admin authentication. Upload data must stay on persistent storage outside releases.
- API error responses are generic for database/order failures; raw credentials and connection strings are not returned. No secrets were added to source or backup.
- SMTP is configured by environment. For production, use verified implicit TLS (`SMTP_SECURE=true`, normally port 465) or a relay guaranteed to require STARTTLS; the current `secure=false` path can otherwise permit a non-TLS relay. Production SMTP was not available for testing. The smoke capture stayed on loopback only.
- Catalog/API responses are not configured for persistent framework caching; product detail queries the database per request and dynamic new slugs remain routable. No stale static product-detail cache or revalidation change was required.
- The local `noreh` database owner role is non-superuser and has no role memberships or create-role/create-database privileges, but it owns the database and can create schema objects. This is local-only. No production Noreh database/role exists yet; create a dedicated production DB and app role with only required database/schema privileges.

## Production status and next action

Production deployment is still **BLOCKED**:

1. Production PostgreSQL 13.23 is end-of-life; do not use or upgrade the shared global cluster for this app. Provision a separate supported PostgreSQL service/cluster (PG18 preferred after provider and restore verification; supported PG17 fallback) and create a dedicated least-privilege app role.
2. cPanel’s Node 22.24.0 package is usable by code and was tested locally, but its EOL is 2027-04-30. Do not change the root NVM/global runtime. Confirm Passenger’s cPanel Node 22 runtime on the actual host and schedule a maintained Node runtime before that date.
3. The account quota is 2 GiB. Keep the existing 4–5 GiB recommendation from Phase 7; server-level free disk does not remove the account quota blocker.
4. Stage on the actual Linux/Passenger stack. Verify Linux Sharp installation, startup, upload persistence, the WAF rate rule, DNS/domain routing, and visual/content parity against the live 200 website.
5. Approve the catalog source and classify the one pending local order plus unreferenced image before any data migration. Keep the smoke DB and all smoke fixtures out of production.

The website backup/checksum results supplied for Phase 7.1 are noted, but do not establish a database or upload restore rehearsal. No deployment or production change was authorized or attempted.

## References

- [Next.js 16 migration guide](https://nextjs.org/docs/app/guides/upgrading/version-16)
- [Next.js 16 ESLint setup](https://nextjs.org/docs/app/api-reference/config/eslint)
- [Official December 2026 Next.js security release](https://nextjs.org/blog/december-2026-security-release)
- [Next.js v16.5.3 release](https://github.com/vercel/next.js/releases/tag/v16.5.3)
- [React version support in Next.js](https://nextjs.org/docs/messages/react-version)
- [Node.js release schedule](https://github.com/nodejs/Release)
- [cross-spawn advisory](https://github.com/advisories/GHSA-ghv9-86vm-4v8m)
- [semver advisory](https://github.com/advisories/GHSA-rfgr-cjwv-66j6)
