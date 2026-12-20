# Dependencies

Every direct dependency is recorded here before it is added. Versions are the ones in the lockfiles, resolved as of 2026-10-15 at scaffold time (`npm install --before`, `uv lock --exclude-newer`). From then on, Dependabot's 7-day cooldown does the cooling.

## `packages/test-ts` (`@fastassert/mcp-test`)

Runtime dependencies: none (by design: nothing at runtime beyond the project's own SDK).

| Dependency | Version | Licence | Why | Reviewed on |
| --- | --- | --- | --- | --- |
| typescript (dev) | 6.0.3 | Apache-2.0 | Compiler and typecheck. `~6.0` because typescript-eslint 8 supports `<6.1`. The CJS build uses `moduleResolution: bundler` (TS 6 deprecates `node10`; output byte-identical); the `jest-ts-types` fixture keeps `node10` with `ignoreDeprecations: "6.0"` to test users still on it. | 2026-11-11 |
| vitest (dev) | 5.0.5 | MIT | Unit tests; also the runner customers use with the helper. | 2026-10-30 |
| eslint (dev) | 10.14.0 | MIT | Lint. Major chosen inside typescript-eslint 8's peer range. | 2026-11-11 |
| @eslint/js (dev) | 10.0.1 | MIT | ESLint's recommended rules. | 2026-10-29 |
| typescript-eslint (dev) | 8.72.1 | MIT | TypeScript parser and rules for ESLint. | 2026-11-11 |
| globals (dev) | 17.14.0 | MIT | Node globals for the ESLint config files. | 2026-11-11 |
| prettier (dev) | 3.9.10 | MIT | Formatting. | 2026-10-29 |
| @types/node (dev) | 22.20.5 | MIT | Types for `process.env`. Major held at 22 (Dependabot ignore): types must match the oldest supported Node. | 2026-10-30 |
| @modelcontextprotocol/sdk (dev) | 1.32.2 | MIT | SDK v1 fixture servers for the helper's tests (R2: "passes on SDK v1 and v2"). Types are never imported from `src/` outside tests. Published 2026-10-23. | 2026-11-10 |
| @modelcontextprotocol/server (dev) | 2.4.0 | Apache-2.0 | SDK v2 fixture servers. Brings `@modelcontextprotocol/core` 2.4.0 and `zod` 4.6.7 (shared with the v1 SDK). Published 2026-10-23. | 2026-11-10 |
| jest (dev) | 30.5.2 | MIT | Runs the Jest fixture project (the preset is a supported entry point). Published 2026-09-18. Adds two dev-only advisories with no fix inside Jest 30 (npm proposes a downgrade to 25): `deepmerge` GHSA-gcqx-w48m-w2h4 (low) and `glob` GHSA-3g3m-2fjr-6pw4 (moderate). Accepted: they only ever see our own test files and are never shipped. Brings `@parcel/watcher` 2.6.0 (required by `jest-haste-map`; a prebuilt native addon used only in watch mode). Its install script (`scripts/build-from-source.js`) is a no-op unless `build_from_source` is set; npm ≥ 11.19 skips it, npm 10 (the Node 22 CI leg) runs it. Pinned by sha512 in the lockfile. | 2026-11-10 |

## `packages/test-py` (`pytest-fastassert`)

| Dependency | Version | Licence | Why | Reviewed on |
| --- | --- | --- | --- | --- |
| pytest | >=8 (9.2.0 locked) | MIT | The plugin's host; the only runtime dependency (by design). | 2026-11-11 |
| hatchling (build) | ==1.33.0 | MIT | Build backend, ported from the legacy SDK's tooling. Pinned exactly: build requirements are not in `uv.lock`. | 2026-11-11 |
| ruff (dev) | 0.17.3 | MIT | Lint and format. | 2026-11-11 |
| mypy (dev) | 2.4.1 | MIT | Strict type checking. | 2026-11-11 |

## CI tools and actions

Pinned by version or commit SHA; Dependabot proposes updates after a 7-day cooldown.

| Dependency | Version | Licence | Why | Reviewed on |
| --- | --- | --- | --- | --- |
| actions/checkout | v7.0.1 (`3d3c42e5`) | MIT | Checkout in every job, `persist-credentials: false`. | 2026-10-29 |
| actions/setup-go | v7.0.0 (`b7ad1dad`) | MIT | Go toolchain for actionlint only. | 2026-10-29 |
| actionlint (CI tool, `go run …@v1.7.12`) | v1.7.12 | MIT | Lints the workflows. | 2026-10-29 |
| actions/setup-node | v7.1.0 (`949feb24`) | MIT | Node 22 and 24 with the npm cache. | 2026-10-29 |
| actions/upload-artifact | v7.0.2 (`cf430e03`) | MIT | `npm-publish.yml`: hands the packed tarball from `build` to `publish` (checked there against build's digest output). | 2026-12-17 |
| actions/download-artifact | v8.0.2 (`9000827c`) | MIT | `npm-publish.yml`: `publish` receives the tarball. | 2026-12-17 |
| astral-sh/setup-uv | v10.3.3 (`68559e99`) | MIT, Apache-2.0 | Installs uv (pinned `version: "0.13.1"`) and the matrix Python. | 2026-11-11 |
| fastassert (`scripts/compat_test.sh`) | 0.1.2 | Apache-2.0 | Packed-tarball compatibility check on Node 24 (`npm 11`; `npm 10.9` crashes in `Arborist.#loadPeerSet` on `vitest@4.1.12` alone; `--ignore-scripts --before=2026-12-20` in `$TMPDIR`, never shipped). | 2026-12-20 |
| vitest (`scripts/compat_test.sh`) | 3.2.4, 4.1.12 | MIT | Older peer-range compatibility matrix (`vitest >=3.2`) in `$TMPDIR` with `--ignore-scripts --before=2026-12-20`. | 2026-12-20 |
| jest, @types/jest (`scripts/compat_test.sh`) | 29.7.0, 29.5.14 | MIT | Older peer-range compatibility matrix (`jest >=29`) in `$TMPDIR` with `--ignore-scripts --before=2026-12-20`. | 2026-12-20 |
