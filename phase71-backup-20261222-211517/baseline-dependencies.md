# Phase 7.1 Baseline Snapshot

Captured before dependency remediation on 2026-12-22.

## Recovery files

- `worktree.patch`: binary-capable Git patch from the then-current working tree relative to `HEAD`.
- `files/`: copies of all then-modified tracked files and then-untracked non-ignored files, preserving relative paths.
- `lockfile-hashes.txt`: SHA-256 hashes for `package.json` and `package-lock.json` at capture time.
- `git-status.txt`: status at capture time.

## Dependency versions

| Package | Baseline |
|---|---:|
| Node.js | 24.19.0 |
| npm | 11.17.0 |
| Next.js | 15.5.31 |
| React / React DOM | 18.2.0 / 18.2.0 |
| TypeScript | 5.2.2 |
| ESLint | 8.57.1 |
| eslint-config-next | 15.5.28 |
| @next/swc-wasm-nodejs | 15.5.28 |
| @netlify/plugin-nextjs | 5.15.1 |

## Baseline audit

The npm advisory service reported 8 findings: 7 moderate and 1 critical.

- `cross-spawn@7.0.6` via ESLint: three Windows process argument/command injection advisories; fixed release is 7.1.1.
- `@typescript-eslint/eslint-plugin`, `parser`, `type-utils`, `typescript-estree`, and `utils`: moderate transitive findings through `minimatch`; installed versions were in the reported vulnerable range.
- `minimatch` under `@typescript-eslint/typescript-estree`: two moderate advisories, installed 10.2.6; audit range included versions below 11.0.8.
- `semver@6.3.1` under `eslint-plugin-import` and `eslint-plugin-react`: one moderate ReDoS advisory; fixed release is 6.3.2.

The production-only audit at this baseline had zero findings.

No passwords, connection strings, or environment files are stored in this backup.
