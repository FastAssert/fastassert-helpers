# @fastassert/mcp-test

Write your MCP server's tool surface to the FastAssert lockfile from your vitest or Jest suite, one test per role. The `fastassert` binary decides whether the surface matches `fastassert.lock`. The helper never reads the lockfile itself.

**Status: v0.1.** Published to npm with provenance from [FastAssert/fastassert-helpers](https://github.com/FastAssert/fastassert-helpers).

## Install

```sh
npm i -D fastassert @fastassert/mcp-test
```

Node 22 or later. Windows is not supported in v0.1.

## Set up the runner

The project root is vitest's `root` (by default the folder with `vitest.config.ts`) or Jest's `rootDir`. Keep `fastassert.yaml`, `fastassert.lock` and `node_modules` there: the helper runs the binary in that folder and writes `.fastassert/` there.

vitest (`vitest.config.ts`), two lines:

```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globalSetup: ["@fastassert/mcp-test/vitest/global"],
    setupFiles: ["@fastassert/mcp-test/vitest"],
  },
});
```

The global setup runs once per test run: it clears `.fastassert/` and writes the run marker. The setup file adds `toMatchLockfile()` in every test file.

Jest (`jest.config.js`), one line:

```js
module.exports = { preset: "@fastassert/mcp-test/jest" };
```

If your Jest config has its own `globalSetup`, it replaces the preset's. Call ours from yours:

```js
module.exports = async (globalConfig, projectConfig) => {
  await require("@fastassert/mcp-test/jest/global").default(
    globalConfig,
    projectConfig,
  );
  // ...your setup
};
```

TypeScript: add `@fastassert/mcp-test/vitest` (vitest) or `@fastassert/mcp-test/jest/types` (Jest) to the `types` list you already have in `tsconfig.json`. Setting `types` turns off automatic `@types/*` inclusion, so keep the entries that are there.

## Write the test

Give the helper a factory that builds a fresh server for a role. One test per role:

```ts
import { expect, it } from "vitest";
import { surface } from "@fastassert/mcp-test";
import { createServer } from "../src/server.js";

it.each(["viewer", "admin"])(
  "%s tool surface matches the lockfile",
  async (role) => {
    await expect(
      surface((role) => createServer(role), { role }),
    ).toMatchLockfile();
  },
);
```

The same test in Jest:

```js
const { surface } = require("@fastassert/mcp-test");
const { createServer } = require("../src/server");

test.each(["viewer", "admin"])(
  "%s tool surface matches the lockfile",
  async (role) => {
    await expect(
      surface((role) => createServer(role), { role }),
    ).toMatchLockfile();
  },
);
```

- Always `await` the assertion. vitest reports a forgotten `await` as an unhandled error; Jest can pass silently. The ESLint rules `@vitest/no-floating` or `jest/valid-expect` catch it. `.not.toMatchLockfile()` is refused.
- A server built once, outside the factory, gives the same list for every role. Build it inside the factory.
- If your server filters by the caller's auth, pass it per role: `surface(factory, { role, authInfo: { scopes: ["read"] } })`. Handlers read it as `extra.authInfo` on SDK v1 (`@modelcontextprotocol/sdk`) and `ctx.http.authInfo` on SDK v2 (`@modelcontextprotocol/server`).
- A low-level `Server` that declares the `resources` capability must also answer `resources/templates/list`. Return `{ resourceTemplates: [] }` if you have none. `fastassert dump` treats a missing handler the same way.

More than one role needs their order, lowest first, in `fastassert.yaml`:

```yaml
schemaVersion: 1
roles: [viewer, admin]
```

## What a failure means

The first run with no lockfile writes `fastassert.lock` locally (plus `.gitattributes` and `.gitignore` entries) and passes; commit them. After that, a role whose surface changed fails with `fastassert audit`'s report. If the change is intended, run `npx fastassert lock --update` and commit the lockfile.

The helper also fails, and never passes, when the binary is missing or is a different `fastassert`, when the runner setup is missing, or when the server cannot be listed.

## Which binary runs

1. `$FASTASSERT_BIN`, if set and not blank. In CI, the FastAssert Action sets it to the binary it verified.
2. `node_modules/.bin/fastassert` in the project root.
3. `fastassert` on `PATH`.

The helper checks that the binary is `fastassert-mcp` (`fastassert version --json`) before using it.

## Parallel test files

Each assertion holds `.fastassert/helper.lock` while it writes its role, so test files can run in parallel. A test that dies holding the lock frees it at the next assertion. A slow binary can outlast the runner's own per-test timeout (5 s by default); raise it for these tests if needed.
