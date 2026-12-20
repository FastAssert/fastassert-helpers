import { expect, inject } from "vitest";
import { matchLockfile } from "./matcher.js";

declare module "vitest" {
  interface Matchers<
    R extends void | Promise<void> = void | Promise<void>,
    T = unknown,
  > {
    /** Writes this role's surface and fails unless `fastassert audit` accepts it. Always `await` it. */
    // `this:` keeps R and T read for eslint without adding a non-function property to Matchers (#11).
    toMatchLockfile(this: R | T | unknown): Promise<void>;
  }
  interface ProvidedContext {
    fastassertRunId: string;
    fastassertRoot: string;
  }
}

// vitest `setupFiles: ["@fastassert/mcp-test/vitest"]`, once per test file.
// The injected values win over inherited env; with no global setup both are
// removed, so an exported parent env never stands in for one (C4).
const runId = inject("fastassertRunId");
const root = inject("fastassertRoot");
if (runId !== undefined && root !== undefined) {
  process.env.FASTASSERT_RUN_ID = runId;
  process.env.FASTASSERT_ROOT = root;
} else {
  delete process.env.FASTASSERT_RUN_ID;
  delete process.env.FASTASSERT_ROOT;
}

expect.extend({
  toMatchLockfile(this: { isNot?: boolean }, received: unknown) {
    return matchLockfile(received, { isNot: this.isNot === true });
  },
});
