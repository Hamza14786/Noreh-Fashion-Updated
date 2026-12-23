# Phase 7 — Production Readiness and Deployment Plan

Date reviewed: 2026-12-22  
Scope: read-only production planning. No production files, WHM/cPanel settings, DNS, databases, source code, or original uploads were changed.

## Executive decision

**Do not deploy the backend by itself.** The current production storefront is described as a static Next.js export, while the current application is a full Next.js server with database-backed APIs and dynamic product detail routes. A separate backend at `api.noreh.pk` will not cause the existing static files to call it or render new product slugs.

**Recommended target:** a controlled migration of the current full Next.js application to Passenger on `noreh.pk`, keeping its existing relative `/api/*`, `/uploads/*`, and `/products/[slug]` paths same-origin. This makes database catalog updates visible to the homepage, catalog filters, search, checkout, and product-detail routes without CORS or a static route-generation step. Keep the existing static document root as the rollback target. Map `api.noreh.pk` to the same application only if cPanel/Passenger can do that without a second divergent app; otherwise redirect the proposed API/admin URL to `https://noreh.pk/admin` and document the final admin URL.

This is conditional, not a go-live approval. Production readiness is **BLOCKED** until the actual PostgreSQL server, supported Node runtime, dependency advisories, domain mapping, and migration source of truth are verified. Node 20 and PostgreSQL 13 are both end-of-life lines as of this review.

## 1. Final code review

The reviewed working tree is on `main`, with a single local base commit visible and no commit/push made. The Phase 6 record confirms all three isolated smoke suites passed, TypeScript passed, the production build passed, and the built local server started and answered read-only requests. The Phase 6 smoke database finished at its clean 20-product / zero-order baseline.

The current diff has no accidental production `localhost:3000` configuration. The only such defaults and loopback SMTP/database checks found by source search are in smoke scripts. Production `app.js` uses Passenger’s injected `PORT`; it has no fixed port. The only `console.log` in production source is the normal startup message. No credential values were found in tracked source. `.env.smoke.local` remains ignored and its destructive flag is `NO`.

Changes visible relative to the current Git base:

- Checkout success responses are checked for an order number before the cart is cleared.
- Product listings keep their gender, category, new-arrival, best-seller, and sale filters when replacing the bundled catalog with API data.
- Homepage sections, collection pages, and search load database-backed products.
- Tailwind’s animation plugin uses an ES module import, avoiding the Node 24 loader failure found during Phase 6.
- Admin smoke coverage now checks storefront create/edit/price/stock/delete propagation, collection/search, cart/wishlist, browser diagnostics, and logout.
- Integration fixtures and pricing expectations match the tested size and current shipping rules.
- Next.js, its environment/SWC packages, and two transitive lock entries were updated in `package-lock.json`.

No unrelated UI redesign or production deployment change is visible. The old `out` and `dist` directories were generated on 2026-10-31, are not current build evidence, and must not be treated as the Phase 6 build. They contain no searchable `/api/products`, `/api/checkout`, or `/api/admin` endpoint references. The public production site itself was not accessible to the web inspection tool, so exact byte-for-byte equivalence between the present source and the live static frontend is **NOT VERIFIED**.

### Complete changed-file inventory

These are the 15 modified tracked files and two untracked local files currently visible in `git status`:

1. `app/best-sellers/page.tsx`
2. `app/checkout/page.tsx`
3. `app/collections/[slug]/page.tsx`
4. `app/kids/page.tsx`
5. `app/men/page.tsx`
6. `app/new-arrivals/page.tsx`
7. `app/page.tsx`
8. `app/sale/page.tsx`
9. `app/women/page.tsx`
10. `components/layout/search-modal.tsx`
11. `components/shop/shop-client.tsx`
12. `package-lock.json`
13. `scripts/smoke-admin-ui.mjs`
14. `scripts/smoke-integration.mjs`
15. `tailwind.config.ts`
16. `components/shop/collection-products.tsx` (new)
17. `PHASE6_PROGRESS.md` (new checkpoint)

The full list is from the current working tree; historical changes cannot be separated reliably by phase because the visible base history has only one commit.

## 2. Runtime compatibility

### Locked versions and Node engines

| Package | Installed/locked version | Declared Node engine | Assessment |
|---|---:|---|---|
| Next.js | 15.5.31 | `^18.18.0 || ^19.8.0 || >=20.0.0` | Node 20.20.2 meets the package engine. |
| Sharp | 0.35.5 | `>=20.9.0` | Node 20.20.2 meets the engine; Linux prebuilt ABI/platform install must be verified on AlmaLinux. |
| pg | 8.23.1 | `>=16.0.0` | Node 20.20.2 meets the package engine; node-postgres states support for supported Node LTS lines. |
| Nodemailer | 10.3.1 | `>=20.0.0` | Node 20.20.2 meets the package engine. |
| Tailwind CSS | 3.3.3 | `>=14.0.0` | Node engine is not a constraint. |
| @netlify/plugin-nextjs | 5.15.1 | `>=18.0.0` | Node engine is not a constraint; this Netlify integration is not required for the cPanel target. |
| eslint-config-next | 15.5.28 | No restrictive engine in lock | Dev dependency is behind Next.js 15.5.31 and is in the audited vulnerable dev tree. |
| TypeScript | 5.2.2 | `>=14.17` | Node engine is not a constraint. |
| @next/swc-wasm-nodejs | 15.5.28 | No restrictive engine in lock | Direct package version is behind Next.js 15.5.31; the tested local build used the local platform toolchain. |

The tested local runtime was Node 24.19.0. The exact cPanel Node 20.20.2 runtime was **not** used for the Phase 6 production build/runtime test. Engine metadata makes Node 20.20.2 code-level compatible with the currently locked packages, but that is not equivalent to a verified deployment runtime.

**Node 20.20.2 is not a safe production choice now:** Node 20 reached EOL on 2026-04-30 and no longer receives normal security updates. cPanel’s current published AlmaLinux package guidance lists Node 22, not Node 24/26. Node 22 is supported until 2027-04-30, so it is only a short runway. Before deployment, WHM must verify which supported, maintained Node line can be installed without changing the runtime used by other projects. Prefer Node 24 or 26 if the provider/cPanel supports it; otherwise use the documented Node 22 package only with an explicit near-term runtime upgrade plan. Do not change the global Node runtime as part of this project without a server-wide impact review.

Next.js 15 is in Maintenance LTS, with its published security-update window extended through 2027-01-31. That is close to this review date. **Plan a reviewed Next.js 16 migration before production launch or before that support cutoff.** Next 16’s documented Node minimum is 20.9, but that does not certify this application on Node 22/24 or cover migration behavior. No Next major upgrade was made in this review.

### PostgreSQL compatibility

The SQL visible in `lib/server/db.ts` and API handlers uses JSONB, standard constraints, `CREATE INDEX IF NOT EXISTS`, `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, `ON CONFLICT`, `FILTER`, advisory transaction locks, `FOR UPDATE`, and `RETURNING`. These constructs predate PostgreSQL 13; no PG14+ syntax or extension dependency was found. `pg@8.23.1` is the client driver.

**Code-level assessment:** the inspected SQL is compatible with PostgreSQL 13 syntax.  
**Runtime assessment:** verified only against the local PostgreSQL 17.11 smoke server. Production server version, extensions, authentication, TLS, and privileges are **NOT VERIFIED**. cPanel’s installed `psql 13.23` is a client version and does not identify the server version.

PostgreSQL 13.23 was its final 13.x release and PostgreSQL 13 is unsupported. Do not put this app on a PG13 server. For a newly provisioned dedicated database, PostgreSQL 18 is the recommended target after confirming provider support and a restore rehearsal; PostgreSQL 17 is also a supported fallback with a shorter support horizon. Do not perform an in-place global PostgreSQL upgrade on the shared server. If its current cluster is PG13 or cannot be safely isolated, provision a separate supported PostgreSQL service/cluster and migrate only approved data.

The application currently runs DDL/migrations and seed-marker logic from request-time `initializeDatabase()`. Its database role therefore needs schema/table ownership or equivalent DDL rights inside this one dedicated database. It must never be a PostgreSQL superuser or have global role/database creation powers. A later hardening change could separate migration credentials from runtime DML, but this review did not alter source.

## 3. Live frontend integration

### Current behavior

The server application uses same-origin relative paths: `/api/products`, `/api/checkout`, `/api/admin/*`, and `/uploads/*`. Product detail pages query the database by slug. New product links are built as `/products/{slug}`. Cart and wishlist are local browser storage. Checkout validates product IDs, prices, sizes, and stock against the API.

A static export on `noreh.pk` does not inherit any of those server handlers. It cannot serve an ungenerated new `/products/{slug}` detail HTML file. The current local static `out`/`dist` artifacts are old and cannot establish that the live page already has API calls. **Backend-only deployment will not synchronize the live storefront.**

### Options

| Option | Benefits | Requirements/risks |
|---|---|---|
| A. Same-origin Apache reverse proxy | Keeps relative API and upload URLs; no browser CORS; can preserve static public assets. | Requires root-managed vhost rules for `/api`, `/uploads`, and extensionless product-detail paths. Static product-detail HTML must not shadow database-backed detail routes. The current live static bundle must also be rebuilt/replaced with a frontend that calls the APIs. Requires a verified proxy path to the Passenger app. |
| B. Separate API origin | Keeps frontend and admin on distinct hostnames; cPanel subdomain app registration is straightforward. | Current requests are relative and generated image paths are root-relative. This option needs runtime API/image base URLs, exact CORS behavior, and cookie/origin decisions. It still cannot create static HTML for new product slugs without a client-rendered generic detail shell and a rewrite/fallback. Highest code and cache coordination burden. |
| C. Controlled dynamic Next migration at `noreh.pk` | Uses the already-tested full Next server and DB-backed slug route. Same-origin API, images, admin, checkout; no CORS. Product create/edit/delete updates are served from the same live catalog. Existing static tree can remain as rollback target. | Changes the root domain from files to a Passenger app at cutover. Requires staging visual/content comparison, resource/quota checks, and a reversible cPanel domain mapping. The proposed `api.noreh.pk/admin` URL needs an additional mapping to the same app or a redirect. |

**Recommendation: Option C.** Stage the complete dynamic app on a temporary subdomain first, validate the actual rendered site and all backend functionality, then switch the primary domain’s cPanel mapping to Passenger while leaving the old static files untouched. Do not cut over by replacing or deleting `public_html`. Keep `api.noreh.pk` as an alias to the same app only after cPanel confirms that mapping is supported; otherwise redirect it to the primary-domain admin route and make the final URL clear.

If keeping the static root is a firm requirement, use Option A only after staging proves vhost routing. Product images like `/products/suit-01.jpg` must remain static; extensionless `/products/{slug}/` requests must reach Next so edits and deletes affect old as well as new details. Proxy `/api` and `/uploads` without caching writes or stale catalog responses. cPanel/WHM must prove this configuration can be applied per-vhost and reversed without affecting other domains.

### Propagation under the recommended design

- Homepage, shop, category, women/men/kids, sale, new arrivals, best sellers, collections, and search consume the database product API after load.
- Product detail requests reach the dynamic Next slug route, including products created after deployment.
- Relative `/uploads/{uuid}.webp` images are served from persistent storage by the same app.
- Cart/wishlist remain browser-local. Checkout revalidates live price/stock and submits to the same-origin API.
- Product edits and deletions appear through the shared database; a deleted slug should return 404. Phase 6 verified these behaviors locally, not on the production host.

## 4. Production database preparation

### Data to include

Use an approved, read-only inventory and export from the actual source of truth. Include only legitimate current product records and their product metadata: stable ID, name, slug, description, category, gender, collection, brand, regular/sale price, stock, SKU, images, colors, sizes, ratings/reviews, tags, featured/new/bestseller flags, material, and care/shipping/return fields.

Include only image files referenced by those approved products: current public product assets and verified legitimate uploaded images. Keep their paths or produce an explicit image-path mapping. Verify every stored image reference resolves after import.

For a live site confirmed to be a static export, do not assume it has a production orders database. If a separate legitimate order source exists, inventory it separately and obtain an explicit retention/import scope before moving any customer data. No customer data is needed merely to launch product management.

### Data to exclude

- The entire `noreh_smoke_test` database and all smoke-created products, orders, email outbox rows, idempotency keys, and uploaded UUID images.
- Any unexplained local test or development orders, customers, or notification records.
- Unreferenced or test uploads.
- Windows `.env` files, secrets, local caches, and static build artifacts.

Do not import `orders` or `order_notifications` from the smoke DB. Do not silently overwrite an existing production catalog with the local 20-product seed.

### Safe migration sequence

1. Identify and approve the catalog source; record product/image counts and a manifest of paths and checksums.
2. Create a new dedicated database and a per-app role with no superuser, CREATEDB, CREATEROLE, replication, or cross-database access. Restrict network access to the application path and require TLS for remote DB traffic.
3. Take a pre-migration database backup and test restoring it into a separate staging database.
4. Rehearse schema initialization and product import on a staging DB. Because app startup seeds the bundled 20 products if the marker is absent and the table is empty, the production bootstrap must create the schema, import the approved catalog, and mark `catalog-seed-v1=complete` before any app request can trigger seed initialization.
5. Preserve IDs/slugs where possible, reject duplicate SKU/slug conflicts, and keep legitimate metadata. Do not overwrite with `ON CONFLICT DO NOTHING` without recording and resolving every conflict.
6. Copy referenced legitimate uploads into `/home/noreh/data/noreh-uploads`; verify readable files and checksums. Keep `public_html` legacy files intact.
7. Compare row counts, unique SKU/slug counts, required fields, price/stock constraints, image-reference resolution, and migration-ledger versions. Run API/admin/read-only storefront checks against staging.
8. Before cutover, take a fresh production DB backup and record its checksum. Retain it off the cPanel account. A backup archive is not considered restore-tested until a separate restore succeeds.

## 5. Deployment package and storage

### Required content

Package the current source and lockfile for a **Linux build**:

- `app.js`, `app/`, `components/`, `hooks/`, `lib/`, `public/`
- `package.json`, `package-lock.json`
- `next.config.js`, `next-env.d.ts`, `tsconfig.json`
- Build config needed by the project: `tailwind.config.ts`, `postcss.config.js`, `.eslintrc.json`; `components.json` only if needed by build/review.
- Linux-built `.next` output and Linux-installed dependencies in the actual release, produced in the staging environment, not copied from this Windows workspace.

Exclude Windows `node_modules`, the current Windows `.next`, `.env.local` and all `.env*.local`, smoke env files, smoke uploads, `out/`, `dist/`, `dist.zip`, `.git/`, `.bolt/`, `.data/`, npm/build caches, smoke scripts, Phase 6 test report, and unrelated legacy archives. Do not package local uploads; migrate only the approved manifest to the external persistent upload path. Do not use the local Windows build artifacts as deployment output.

### Measured and estimated space

Measured locally: `node_modules` 507.9 MiB (Windows, all installed dependencies), `.next` 284.6 MiB, `public/` 27.4 MiB, and each of old `out/` and `dist/` about 30 MiB. The full local workspace was about 935 MiB and includes excluded directories. Linux production dependency and build sizes are **NOT VERIFIED**.

Conservative planning estimate for one release with Linux dependencies, `.next`, source/public assets, and modest logs: **0.8–1.0 GiB**, excluding uploads and build cache. Two retained releases plus a build workspace can approach or exceed 2 GiB. With a 2 GiB account quota, rollback retention and upload growth are unsafe. Request at least **4 GiB quota**, preferably **5 GiB**, then confirm actual account usage and Linux build size before deployment. The prior ~34 GB server free-space estimate does not override the account quota.

## 6. Production environment inventory

Set values in cPanel’s app environment UI or the approved secret manager, never in the deployment archive or Git.

| Variable | Required? | Purpose |
|---|---|---|
| `DATABASE_URL` | Yes | Production-only database connection string; keep secret. |
| `DATABASE_SSL` | Yes when DB requires TLS | Use `true` only with a valid trusted server certificate; do not disable certificate verification to make a connection work. |
| `ADMIN_EMAIL` | Yes | Dedicated admin login identity. |
| `ADMIN_PASSWORD` | Yes | Unique secret; app rejects values shorter than 8 characters. |
| `ADMIN_SESSION_SECRET` | Yes | Independent random secret, at least 32 characters. |
| `UPLOAD_DIR` | Yes | `/home/noreh/data/noreh-uploads`, outside release/app directories. |
| `SMTP_HOST` | For order email | Approved SMTP relay host. |
| `SMTP_PORT` | For order email | Prefer the provider’s TLS submission port, commonly 465 or a verified STARTTLS relay. |
| `SMTP_SECURE` | For order email | `true` for implicit TLS on the selected port. |
| `SMTP_FROM` | For order email | Verified sender address. |
| `ORDER_NOTIFICATION_EMAIL` | Recommended | Order alert recipient; otherwise falls back to `ADMIN_EMAIL`. |
| `SMTP_USER` / `SMTP_PASSWORD` | If relay requires auth | Set both or neither. Keep values secret. |
| `PORT` | No manual value | Passenger injects this; do not hardcode it. |
| `NODE_ENV` | App sets production | `app.js` sets `production`. |
| `BASE_URL` | No for same-origin target | Smoke-only in this repo; do not set production to localhost. |
| `NEXT_PUBLIC_API_BASE_URL` | No currently | Not used by current source. Same-origin target needs none. |

The mail code uses Nodemailer. Confirm the chosen relay enforces TLS and is not a customer-facing capture host. Phase 6’s local SMTP capture configuration must never be copied to production.

## 7. Security review

- `npm audit --omit=dev`: **0 production dependency advisories** at review time.
- Full `npm audit`: **8 development-tree advisories (7 moderate, 1 critical)**. The critical `cross-spawn@7.0.6` finding is a Windows command-injection advisory through ESLint; it does not affect the Linux production-only runtime tree, but the dev/build tree is vulnerable if the affected Windows command-spawn path is exercised. Moderate findings involve transitive ESLint/TypeScript tooling, `minimatch`, and `semver`. npm reports targeted fixes available. Before an approved release build, resolve these narrowly, align `eslint-config-next` with the chosen Next version, and rerun audit/build. Do not run blanket `npm audit fix --force`.
- Authentication uses a stateless signed cookie, HttpOnly, Secure in production, SameSite=Strict, 8-hour expiry, and constant-time hash comparisons. Password and session secret minimum lengths are enforced.
- Login throttling is in-memory per Node process and resets on restart; it is not a shared rate limiter across Passenger workers. Confirm worker count and use a host/WAF rate limit or add a reviewed shared limiter before exposing admin login publicly.
- Product write, order, upload, and notification retry APIs check admin authentication. Checkout validates server-side price, stock, size, and idempotency.
- Uploads are size/type/pixel bounded and decoded/re-encoded by Sharp before writing a random WebP filename. Keep uploaded files outside release directories and back them up.
- CORS is not implemented. The recommended same-origin design needs no browser CORS. Do not expose the frontend to an API subdomain without an explicit allowlist and URL/image/cookie plan.
- No credentials are present in reviewed source. Production secrets remain **NOT VERIFIED** until provisioned by the operator.

## 8. Ordered deployment plan

### Phase A — Read-only server discovery

Run these before changing WHM/cPanel, DNS, database, or production files.

**WHM root/admin read-only checks** (a host operator runs these):

```bash
cat /etc/os-release
/usr/local/cpanel/cpanel -V
rpm -q ea-apache24-mod-passenger ea-apache24-mod_env ea-nodejs20 ea-nodejs22 ea-nodejs24 ea-nodejs26
df -h /home
quota -s -u noreh
httpd -M | egrep 'proxy|rewrite|passenger'
```

Package queries may report packages not installed; record each result. Check whether cPanel’s current supported Node packages include a maintained line, whether Application Manager can map the primary domain to Passenger, whether an additional API hostname can reach the same app, current AutoSSL coverage, account resource limits, and the exact Passenger startup/env behavior. Inspect Apache includes/virtual hosts read-only; do not rebuild/restart Apache.

**noreh cPanel user read-only checks**: record the selected Node/npm paths and versions; inspect app/domain mappings and quota; verify upload directory parent permissions; inspect existing public_html file count/size. Do not print environment secrets.

**DBA / authorized DB account read-only check** (use the intended connection without placing a password in command history):

```sql
SELECT version(), current_database(), current_user, inet_server_addr(), inet_server_port();
SHOW server_version_num;
```

Also confirm database owner, role flags/memberships, TLS, backup/restore process, extensions, and connection limits. The cPanel client version is not a substitute.

**DNS/SSL read-only check**: inspect current A/AAAA/CNAME and TTL for `noreh.pk` and proposed `api.noreh.pk`; verify certificate coverage and current HTTP/HTTPS behavior. Do not change DNS yet.

### Phase B — Blockers and change approval

Before provisioning:

1. Select the supported Node runtime after WHM checks. Do not use EOL Node 20.
2. Approve a Next.js 16 migration plan and targeted dev-tool advisory fixes. Those source/dependency changes are outside this read-only phase and require a separate implementation/review.
3. Confirm the production catalog source and exact product/image manifest. Do not use smoke DB data.
4. Obtain quota increase and determine whether the existing cPanel account can host the dynamic app and rollback release.
5. Confirm the target architecture/domain mapping: primary domain dynamic app, and whether `api.noreh.pk` is an alias or redirect.
6. Test restoring the supplied `public_html.tar.gz` in an isolated directory. Create and test separate backups for the database, upload files, cPanel/Apache mapping, and deployment package. The archive alone is not a full restore test.

### Phase C — Staging under the noreh account

After explicit go-ahead for production-environment modifications:

1. Create a staging subdomain and SSL certificate; point only the staging hostname at the server.
2. Create `/home/noreh/apps/noreh-backend-staging` and a separate persistent staging upload path. Keep both outside `public_html`.
3. Provision a separate staging database/user. Never point staging at the original or production database.
4. Build/install dependencies for Linux with the selected runtime from a reviewed lockfile. Do not upload Windows `node_modules`; run a clean `npm ci` on Linux. Run targeted audit, typecheck, production build, then production-only install/prune as supported by the verified process.
5. Register the staging application in cPanel/Passenger with startup `app.js`; verify Passenger supplies `PORT`. Set staging env through cPanel secret configuration. Create `tmp/restart.txt` when the platform’s Passenger workflow requires it.
6. Verify homepage, admin login/logout, APIs, uploads, dynamic product detail, all filters/search, checkout, order/email flow, browser console/network, process restart, and quota usage against staging.
7. Compare the staging site visually and textually against the current live site. Resolve content/design drift before cutover.

### Phase D — Production database and data migration

1. Provision a new dedicated supported PostgreSQL database and per-app role, or use a separate managed instance if the shared cluster is PG13/unsupported.
2. Take a fresh, checksummed production backup and prove restore to a separate staging DB.
3. Bootstrap schema and import only the approved product/image manifest. Ensure `catalog-seed-v1=complete` is recorded before the first app request so the request-time initializer cannot insert the bundled seed over a production catalog.
4. Verify counts, distinct SKU/slug counts, required fields, image checksums and path resolution, stock/price totals, schema migration versions, and absence of smoke order/email records.
5. Point a staging build at the migrated staging DB and run all read-only storefront/admin checks. Capture a rollback DB backup immediately before cutover.

### Phase E — Production app registration and cutover

1. Create versioned release and persistent upload directories. Keep old static `public_html` untouched.
2. Install/build the approved Linux release in the application directory under the noreh account; use Passenger’s registered application root and injected port. Do not bind a public custom port or change global Node.
3. Provision env secrets using cPanel’s application environment mechanism. Confirm production DB identity, persistent upload path, and SMTP TLS settings before enabling order creation.
4. Register the primary domain with the dynamic app during a maintenance window or low-traffic window. If cPanel cannot stage the mapping without changing the live route, use a temporary preview domain and make the final route switch a single documented WHM/cPanel action.
5. Keep DNS unchanged if the existing domain already points at this host. If `api.noreh.pk` is used, create its DNS and SSL only after the hostname mapping is approved. Do not make Apache proxy changes without root-reviewed, per-vhost configuration and a staged test.
6. Smoke the primary domain: homepage, login/logout, products API, new product slug, existing product slug, image, category/collection/search, cart/wishlist, checkout, email, admin update/delete, and unauthorized access. Use a clearly identified low-value production test product/order only with explicit production-test approval; default verification should be read-only and use staging.
7. Monitor Apache/Passenger and app logs, DB connections, disk/quota, 4xx/5xx, SMTP, and checkout completion. Keep the previous static document root and release backup available through an agreed observation window.

### Phase F — Rollback

1. If the app or frontend integration fails, stop the cutover and route the primary domain back to the previous static document root using the saved cPanel mapping/config. Do not delete `public_html`.
2. Keep the production database and persistent upload directory intact. Do not restore/overwrite them as part of an application rollback.
3. If a DB migration itself is defective, stop application writes and have the DBA restore the pre-migration backup to a separate database, validate it, then switch the app connection only after approval. Never reset the shared server cluster or the original database.
4. Roll back the `api` mapping/redirect independently if it was added. Restore prior DNS only if DNS was changed.
5. Record the failure, preserve logs, and rehearse the rollback again before another cutover.

## 9. Access boundaries

| Work | Account |
|---|---|
| Read server OS/cPanel/Passenger package state, Apache modules/includes, global resource and service status | WHM root/admin; read-only during discovery |
| Install/enable a supported Node package or Passenger/Apache module | WHM root only; server-wide impact review and separate approval |
| Create subdomain/domain mapping, AutoSSL, cPanel app registration and env settings | cPanel/WHM domain administrator; exact ownership depends on DNS/SSL provider |
| App directories, Linux npm install/build, app restart file, application logs and persistent upload permissions | `noreh` cPanel account |
| Production DB/database role provisioning and backups | PostgreSQL DBA/authorized account; no global role/auth config changes |
| DNS records | DNS zone owner/provider; use staged TTL and reversible record change |
| Apache vhost reverse-proxy include (only for Option A fallback) | WHM root/admin; per-vhost include, not a global rewrite |

## 10. Blockers and exact next action

### Blockers

1. Actual production PostgreSQL server/version and current catalog source are unknown.
2. cPanel Node 20.20.2 is EOL; supported maintained Node 24/26 availability is not established. cPanel documentation currently confirms Node 22 on AlmaLinux, but Node 22 also has a near-term 2027-04-30 EOL.
3. Next 15’s maintenance window ends 2027-01-31; current lock is 15.5.31. A supported Next 16 path is needed.
4. Full npm audit reports eight development-tree advisories (including critical Windows-only cross-spawn); targeted fixes and fresh audit are outstanding.
5. The live frontend is static and was not directly inspectable here. Existing local static artifacts are from October 31 and do not prove API integration. A staging visual/content comparison is mandatory.
6. The cPanel primary-domain Passenger mapping, admin alias behavior, quota headroom, and exact Apache/Passenger integration are not verified.
7. The supplied website archive has a checksum history but no verified full restoration in this review.

### Exact next action

Have the WHM operator run the **read-only** Phase A commands above and return the package/runtime, Apache-module, quota, and domain-mapping results. In parallel, have the authorized DBA return the production server identity/version and a read-only catalog/order/image inventory. Do not provision or cut over until those outputs establish a supported runtime/database and an approved migration source.

## Status labels

- **VERIFIED:** Phase 6 isolated suites; local Node 24.19.0 build/typecheck/runtime; local PostgreSQL 17.11 smoke DB; local uploads/SMTP isolation; source has same-origin relative API paths and dynamic DB-backed product route; production-only npm audit had 0 advisories at audit time.
- **COMPATIBLE AT CODE LEVEL:** Current locked Next 15 / Sharp / pg / Nodemailer engines accept Node 20.20.2; inspected SQL constructs are compatible with PostgreSQL 13 syntax. This does not make EOL Node 20 or PG13 suitable production targets.
- **NOT VERIFIED:** Production Node runtime, PostgreSQL server/version/credentials/permissions, Linux Sharp install, production source-of-truth catalog, production image inventory, live static source equivalence, cPanel mapping/proxy feasibility, account quota headroom, SSL/DNS state, end-to-end production SMTP, and full backup restoration.
- **BLOCKED:** Deployment on Node 20 or PostgreSQL 13; backend-only deployment behind the current static storefront; cutover before supported runtime/Next plan, dev audit remediation, approved data manifest, quota, and reversible domain mapping are resolved.

## References

- [Next.js 15 installation requirements](https://nextjs.org/docs/15/pages/getting-started/installation)
- [Next.js support policy](https://nextjs.org/support-policy)
- [Next.js 16 upgrade requirements](https://nextjs.org/docs/app/guides/upgrading/version-16)
- [Node.js release schedule](https://github.com/nodejs/Release)
- [Sharp installation requirements](https://sharp.pixelplumbing.com/install/)
- [Nodemailer requirements](https://nodemailer.com/)
- [node-postgres compatibility](https://node-postgres.com/)
- [PostgreSQL version support](https://www.postgresql.org/support/versioning/)
- [cPanel Passenger applications](https://docs.cpanel.net/knowledge-base/web-services/using-passenger-applications/)
- [cPanel Node.js application deployment](https://docs.cpanel.net/knowledge-base/web-services/how-to-install-a-node.js-application/)
- [cPanel Node.js versions for AlmaLinux](https://support.cpanel.net/hc/en-us/articles/360052155074-What-version-of-NodeJS-does-cPanel-offer)
- [cross-spawn Windows command-injection advisory](https://github.com/advisories/GHSA-ghv9-86vm-4v8m)

## Phase 7.1 update — 2026-12-22

The Phase 7.1 operator supplied updated production host facts: AlmaLinux 9.9, cPanel 138.0 build 46, Passenger 6.3.0, cPanel Node 20.20.2 plus available `ea-nodejs22` 22.24.0, and root NVM Node 24.14.0. The running PostgreSQL binary is 13.23. The server has about 34 GB free and 12 GB RAM, while the Noreh account quota is 2 GiB. No Noreh Passenger app or cPanel PostgreSQL database exists. The existing website returns HTTP 200 and its supplied backup/live-file checksum checks passed. These facts supersede the earlier “server version/runtime unknown” items, but do not authorize global runtime changes or a production cutover.

The local app is now migrated to patched Next.js 16.5.3 and has passed typecheck, production build, all three isolated smoke suites, and a loopback production-server check under an isolated Node 22.24.0 runtime. Full and production-only npm audits both report zero findings. React remains at 18.2.0 because Next 16 supports it and the existing component dependencies declare React 18 peer ranges; Next marks React 18 deprecated and Next 17 will require React 19. Details and the local catalog inventory are in [PHASE71_REMEDIATION_REPORT.md](</C:/Users/webhelp/Downloads/Noreh Fashion/NorehFashion-main/PHASE71_REMEDIATION_REPORT.md>) and [PHASE71_CATALOG_INVENTORY.json](</C:/Users/webhelp/Downloads/Noreh Fashion/NorehFashion-main/PHASE71_CATALOG_INVENTORY.json>).

The production blockers are now specific: PostgreSQL 13.23 is unsupported and no application database exists; the 2 GiB account quota is below the release/rollback plan; cPanel Node 22.24.0 has only a short support runway to 2027-04-30; Linux Passenger/Sharp runtime behavior and domain mapping still need staging verification. Provision a separate supported PostgreSQL service and increase the account quota before staging. Do not replace or upgrade shared Node/PostgreSQL services as part of this application change.

