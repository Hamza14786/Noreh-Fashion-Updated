# Phase 9.1 — Noreh Linux Deployment Package Report

Prepared: 2026-12-22 (Asia/Karachi)  
Scope: local package preparation and verification only. No WHM/cPanel, production host, database, DNS, Apache, Passenger, shared service, original local database, `.env.local`, or original uploads were changed. No Git commit/push or deployment was performed.

## Deliverables

- Source archive: `C:\Users\webhelp\Downloads\Noreh Fashion\NorehFashion-main\noreh-deployment-source.tar.gz` (28,911,270 bytes; 27.57 MiB)
- SHA-256 sidecar: `C:\Users\webhelp\Downloads\Noreh Fashion\NorehFashion-main\noreh-deployment-source.tar.gz.sha256`
- Environment template: `C:\Users\webhelp\Downloads\Noreh Fashion\NorehFashion-main\noreh-production.env.example`
- Catalog review manifest: `C:\Users\webhelp\Downloads\Noreh Fashion\NorehFashion-main\noreh-catalog-migration-review-manifest.json`
- This report: `C:\Users\webhelp\Downloads\Noreh Fashion\NorehFashion-main\PHASE91_DEPLOYMENT_PACKAGE_REPORT.md`

Archive SHA-256: `ACAB2D2C0CA8682F59CA5D3934563E6566573AABAA688CBEBD4B998B3353A102`

## Archive scope

The archive contains the full current `app/`, `components/`, `hooks/`, `lib/`, and `public/` source/assets, plus `app.js`, `package.json`, `package-lock.json`, `next.config.js`, `next-env.d.ts`, `tsconfig.json`, `tailwind.config.ts`, `postcss.config.js`, `eslint.config.mjs`, `components.json`, and `.gitignore`. It contains 238 tar entries. Dynamic Next routes are retained, including API handlers, `/products/[slug]`, and `/uploads/[filename]`.

Explicitly excluded: Windows `node_modules`, `.next`, `.git`, `.data`, `.env*` files, local databases, `public/uploads`, smoke scripts/fixtures, `phase71-backup-*`, `out`, `dist`, `dist.zip`, temporary/cache/log files, and local phase records. The three required Phase 7/7.1/6 records were read and preserved in the workspace, not included in the runtime source archive. The archive includes public product/brand assets from `public/`.

Archive listing verification found all required source/config files. No excluded data or environment files were found. The `app/uploads/[filename]` source route is present by design; it is not a local uploaded-data directory. No env file, credential value, local DB, or private upload file is packaged. The env template contains placeholders only.

## Compatibility review

- Runtime checked locally: Node `v24.19.0`, npm `11.17.0`.
- Lockfile exact versions: Next `16.5.3` (Node `>=20.9.0`); Sharp `0.35.6` (Node `>=20.9.0`); `pg` `8.23.1` (Node `>=16.0.0`); Nodemailer `10.3.1` (Node `>=20.0.0`); React/React DOM `18.2.0`; TypeScript `5.9.3`; ESLint `10.17.0` (Node `^20.19.0 || ^22.13.0 || >=24`); `eslint-config-next` and `@next/swc-wasm-nodejs` `16.5.3`. All satisfy Node 24.19.0. The full exact dependency graph is pinned by the included lockfile.
- `package.json` declares compatible ranges for Next/Sharp; use `npm ci` so the exact lockfile versions are installed.
- `app.js` requires Passenger to inject a valid `PORT`, starts Next in production mode, and listens on that port. It has no development-port fallback. Do not set `PORT` yourself. Passenger owns request routing; the app’s `server.listen(PORT)` binding is the normal Passenger custom-startup pattern. Confirm cPanel’s Node application uses `app.js` as startup file and its generated Passenger configuration supplies the assigned port.
- `next.config.js` has no static export; `images.unoptimized` means image delivery does not depend on Next’s native image optimizer. Sharp is still required for admin image upload decode/re-encode and must install with Linux x64 native binaries on AlmaLinux. Windows installation/build does not prove this. Verify with `npm ls sharp` and a staging upload/retrieval test after Linux `npm ci`.
- `/products/[slug]`, API routes and upload serving remain in the server app. The build rendered category/collection parameter pages and left product detail/API/upload dynamic. Runtime behavior and the route list were confirmed by the local build.
- Upload handler and serving route use `UPLOAD_DIR`, with fallback to `.data/uploads`. Production must set `/home/noreh/data/noreh-uploads`, create it with owner `noreh`, and preserve it across releases. Confirm Passenger can read/write it and that the path is outside public_html and release directories.
- PostgreSQL uses `DATABASE_URL`; TLS is enabled only with `DATABASE_SSL=true` and certificate verification. A new `pg` Pool is created from the environment. Request-time initialization performs advisory-lock-serialized DDL/migrations and seed-marker logic, so the app DB role needs schema/table DDL permissions in this dedicated database. It must not be a superuser or have global role/database powers. Production PG18 provisioning and authentication/TLS remain external and unverified.
- Critical data-bootstrap behavior: if no `catalog-seed-v1` marker exists and the products table is empty, the first request inserts bundled seed products and marks seeding complete. Before allowing requests on a migrated catalog, staging/production bootstrap must import only owner-approved catalog rows and set/verify the marker in the documented migration sequence. Do not allow an empty production database to receive traffic unintentionally.
- Production secrets required: `DATABASE_URL`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` (minimum 8 characters), and independent `ADMIN_SESSION_SECRET` (minimum 32 characters). `DATABASE_SSL=true` when required by the DB provider. SMTP variables are required for order notifications; use verified TLS. Do not add `PORT`, `NODE_ENV`, `BASE_URL`, or `NEXT_PUBLIC_API_BASE_URL`; Passenger supplies the port, `app.js` sets production mode, and current app URLs are same-origin.

## Verification results

- `npm.cmd run typecheck`: PASS.
- `npm.cmd run lint`: PASS, 0 errors and 11 warnings (existing effect-state, image, and navigation warnings).
- `npm.cmd run build`: PASS on Node 24.19.0, Next 16.5.3; dynamic product/API/upload routes appeared in output. Build emitted the existing React 18 deprecation notice for Next 16.
- Full and production-only npm audits: NOT VERIFIED in this run. Both requests to `registry.npmjs.org` failed from the restricted workspace network. Phase 7.1 separately records zero full and production-only advisories for its then-current lockfile; rerun both audits in an approved network-enabled environment against this exact packaged lockfile before staging.
- Linux `npm ci`, AlmaLinux Sharp native load, real Passenger startup, PostgreSQL 18 connection, SMTP, persistent upload, and domain mapping: NOT VERIFIED locally; staging verification is required.
- Archive list and exclusions: PASS; 238 entries, required source/config present, no env files, `.git`, `node_modules`, `.next`, `.data`, legacy exports, backup folder, smoke fixtures/scripts, or upload-data folder. SHA sidecar matches the archive hash above.

## Catalog migration review

`noreh-catalog-migration-review-manifest.json` is a review artifact, not a migration payload or authorization. It records the 20-product local inventory and referenced image paths/checksums only for review. The local DB is not approved as the production source of truth. It explicitly excludes the unclassified pending order and the unreferenced upload; it proposes no changes for the DB-only slug, seed-only slug, or stock discrepancy. Owner approval and source-of-truth confirmation are required before any migration. No records or images were copied by this phase.

## Staging checklist

1. Confirm the staging cPanel app is isolated to this Noreh application and uses the dedicated Node 24.19.0 binary; do not change shared Node/PostgreSQL services. Confirm account usage/quota and staging subdomain mapping.
2. Provision/use the separate supported PostgreSQL 18 service and dedicated least-privilege role. Verify TLS and connectivity from staging, role attributes, schema permissions, backup and a restore rehearsal.
3. Extract the archive into a versioned release directory. Configure all placeholders through cPanel environment settings/secret manager, create persistent upload storage owned by `noreh`, and set Passenger startup file to `app.js`.
4. Install/build using the exact commands below; verify `sharp` loads on Linux and no Windows build/dependency artifacts are present.
5. Before app traffic, rehearse schema initialization and the approved catalog import in staging. Verify seed marker behavior, product/image references, counts, unique IDs/slugs/SKUs, and all deliberate exclusions.
6. Restart through cPanel/Passenger. Verify homepage, static assets, shop/category/collection/search, a known and newly created product slug, product API, admin session/login/logout, unauthorized admin API rejection, upload and persistent retrieval, checkout validation/order flow, and SMTP TLS delivery. Check logs and browser/network errors.
7. Put upstream shared login limiting in place for `POST /api/admin/login`: start at 8 attempts per 15 minutes per verified client IP, then block or challenge for 15 minutes. Enforce at a shared Cloudflare WAF/rate-limit layer if Cloudflare is the trusted proxy, or via the host’s shared upstream rule. Restrict direct origin access so clients cannot spoof `X-Forwarded-For`; app memory counters are per-process and reset on restart, so they are not sufficient protection.
8. Compare staging visuals/content against the existing live HTTP 200 site and verify the current site remains unaffected. Record archive checksum, release path, environment-change record, test evidence, and rollback owner before any separately approved cutover.

## Staging build and startup commands

Run as the `noreh` account in the staging release directory. Use the dedicated binary explicitly and let cPanel/Passenger manage the process:

```bash
export PATH=/opt/noreh-runtime/node-v24.19.0-linux-x64/bin:$PATH
node --version                         # must report v24.19.0
npm --version                          # verify expected npm 11.17.0
npm ci --include=dev
npm run typecheck
npm run lint
npm run build
npm prune --omit=dev
npm ls --omit=dev
node -e "require('sharp'); console.log('Sharp Linux load OK')"
mkdir -p /home/noreh/data/noreh-uploads
chmod 750 /home/noreh/data/noreh-uploads
```

Set directory ownership to `noreh` using the approved cPanel/file-manager procedure. Do not run `node app.js` as an unmanaged persistent production process. In cPanel Node.js app settings select the dedicated runtime, set the application root to the versioned release, set startup file `app.js`, add environment variables, and use the supported Passenger restart action. Passenger injects `PORT`; do not configure a fixed listener port. The commands above are for staging only until a separate deployment approval.

## Rollback procedure

For an approved cutover that fails staging/production verification: use cPanel’s reversible application/domain mapping to point the domain back to the preserved existing `public_html` static site/release, then confirm the live site is HTTP 200 and assets/routes behave as before. Do not delete/overwrite the old document root or shared service. Disable the new app’s traffic while preserving logs and the failed release for review. Keep the dedicated database and uploads intact; do not restore or delete data as part of an app-code rollback. If database writes occurred, stop and use the separately rehearsed database recovery plan after owner authorization. Record the rollback time and reason. Never perform a global Node/PostgreSQL rollback or modify other projects.

## Unresolved blockers

- npm audit could not complete due network access; exact lockfile must be audited online before a deployment decision.
- Linux native Sharp install and Node 24.19.0 Passenger binding/startup are not proven on the actual AlmaLinux/cPanel host.
- Dedicated PostgreSQL 18, staging DB restore, DB role, catalog source approval/bootstrap and image source verification remain pending.
- Shared upstream admin login rate limit and trusted proxy/origin restrictions must be implemented and verified by the responsible host/edge operator.
- SMTP provider TLS, staging domain mapping, visual parity and rollback mapping remain to be checked in staging.

This phase stops after package preparation and verification. No production deployment was attempted.
