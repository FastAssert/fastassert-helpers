import { randomUUID } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { HelperError } from "./binary.js";
import { fastassertDir } from "./lock.js";

type Env = Readonly<Record<string, string | undefined>>;

/** Run IDs, roles and views: Go's `surface.ValidID`. */
export const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

const SETUP_HINT = [
  "@fastassert/mcp-test: the run was not set up. Add the helper's setup to your test runner config:",
  '  vitest: globalSetup: ["@fastassert/mcp-test/vitest/global"], setupFiles: ["@fastassert/mcp-test/vitest"]',
  '  jest:   preset: "@fastassert/mcp-test/jest"',
  '  jest with your own globalSetup: call await require("@fastassert/mcp-test/jest/global").default(globalConfig, projectConfig) from it',
].join("\n");

/**
 * The run ID and project root that the runner's global setup handed to this
 * worker (C4). Never read back from `.fastassert/run.json`: a stale marker
 * from an earlier run must not be reused.
 */
export function currentRun(env: Env = process.env): {
  runId: string;
  root: string;
} {
  const runId = env.FASTASSERT_RUN_ID;
  const root = env.FASTASSERT_ROOT;
  if (runId === undefined || root === undefined)
    throw new HelperError(SETUP_HINT);
  if (!ID_RE.test(runId))
    throw new HelperError(
      `${SETUP_HINT}\n(FASTASSERT_RUN_ID is not a valid run ID)`,
    );
  if (!isAbsolute(root))
    throw new HelperError(
      `${SETUP_HINT}\n(FASTASSERT_ROOT is not an absolute path)`,
    );
  return { runId, root };
}

/**
 * The body of the runners' global setup, once per run (C3): clears
 * `<root>/.fastassert/` (refusing a symlink or a file there) and writes the
 * run marker `{"runId":"<id>"}` plus a newline, which `fastassert surface`
 * checks (ADR-9). Returns the new run ID.
 */
export async function startRun(
  root: string,
  newId: () => string = randomUUID,
): Promise<string> {
  const id = newId();
  if (!ID_RE.test(id))
    throw new HelperError(
      `run ID ${JSON.stringify(id)} must match ${ID_RE.source}`,
    );
  await rm(await fastassertDir(root), { recursive: true, force: true });
  const dir = await fastassertDir(root);
  await writeFile(join(dir, "run.json"), JSON.stringify({ runId: id }) + "\n", {
    flag: "wx",
    mode: 0o644,
  });
  return id;
}
