// Golden end-to-end with the real fastassert-mcp binary (C12). Local only:
// set FASTASSERT_E2E_BIN to a binary built from
// FastAssert/fastassert-cli main (go build -o $TMPDIR/fastassert ./cmd/fastassert).
// In CI this suite shows as skipped.
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { matchLockfile } from "./matcher.js";
import { startRun } from "./run.js";
import { runBinary } from "./binary.js";
import { buildEnvelope, surface, type CapturedSurface } from "./surface.js";
import { golden as readGolden, type GoldenName } from "../test/golden.js";
import { tempDir } from "../test/fake.js";
import * as v1 from "../test/servers/v1.js";

const BIN = process.env.FASTASSERT_E2E_BIN ?? "";
const PRODUCER = { name: "@fastassert/mcp-test", version: "0.1.0" };

/** The parent env minus anything that would put the binary in CI mode. */
function childEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (k !== "GITHUB_ACTIONS" && !k.startsWith("FASTASSERT_")) env[k] = v;
  }
  return { ...env, CI: "" };
}

/** A temp project whose run marker says run-1. */
function projectDir(): string {
  const dir = realpathSync(tempDir("fa-e2e-"));
  mkdirSync(join(dir, ".fastassert"));
  writeFileSync(join(dir, ".fastassert", "run.json"), '{"runId":"run-1"}\n');
  return dir;
}

const run = (dir: string, args: string[], stdin?: string) =>
  runBinary(BIN, args, {
    cwd: dir,
    timeoutMs: 30_000,
    env: childEnv(),
    ...(stdin === undefined ? {} : { stdin }),
  });

async function writeAndAudit(dir: string, role: string, scopes: string[]) {
  const c = await surface(() => v1.tenant(), { role, authInfo: { scopes } });
  const env = buildEnvelope(c, "run-1", PRODUCER);
  const w = await run(
    dir,
    ["surface", "--stdin", `--role=${role}`, "--view=default", "--write"],
    env,
  );
  expect(w.code, w.stdout + w.stderr).toBe(0);
  return run(dir, ["audit", "--surface-only", `--role=${role}`]);
}

describe.skipIf(BIN === "")(
  "golden end-to-end (real binary)",
  { timeout: 60_000 },
  () => {
    it.each(["full", "templates", "empty"] as GoldenName[])(
      "%s: the helper's envelope gives the golden surface byte for byte",
      async (name) => {
        const c = await surface(() => v1.golden(name), { role: "viewer" });
        const want = readGolden(name);
        const fixed: CapturedSurface = { ...c };
        if (want.server !== undefined) fixed.server = want.server;
        else delete fixed.server;
        const env = buildEnvelope(fixed, "run-1", PRODUCER);
        const dir = projectDir();

        const p = await run(
          dir,
          ["surface", "--stdin", "--role=viewer", "--view=default", "--print"],
          env,
        );
        expect(p.code, p.stderr).toBe(0);
        const golden = readFileSync(
          new URL(`../test/golden/${name}.surface.json`, import.meta.url),
          "utf8",
        );
        expect(p.stdout).toBe(golden);

        // The CLI accepts the helper's run marker: write, then a local audit
        // with no lockfile writes one and exits 0.
        const w = await run(
          dir,
          ["surface", "--stdin", "--role=viewer", "--view=default", "--write"],
          env,
        );
        expect(w.code, w.stderr).toBe(0);
        const a = await run(dir, ["audit", "--surface-only", "--role=viewer"]);
        expect(a.code, a.stdout + a.stderr).toBe(0);
        expect(existsSync(join(dir, "fastassert.lock"))).toBe(true);
      },
    );

    it("two roles with roles: in fastassert.yaml both pass, written admin first", async () => {
      const dir = projectDir();
      writeFileSync(
        join(dir, "fastassert.yaml"),
        "schemaVersion: 1\nroles: [viewer, admin]\n",
      );
      const admin = await writeAndAudit(dir, "admin", ["read", "write"]);
      expect(admin.code, admin.stdout + admin.stderr).toBe(0);
      const viewer = await writeAndAudit(dir, "viewer", ["read"]);
      expect(viewer.code, viewer.stdout + viewer.stderr).toBe(0);
    });

    it("two roles without fastassert.yaml: the second audit exits 2 naming roles:", async () => {
      const dir = projectDir();
      const admin = await writeAndAudit(dir, "admin", ["read", "write"]);
      expect(admin.code, admin.stdout + admin.stderr).toBe(0);
      const viewer = await writeAndAudit(dir, "viewer", ["read"]);
      expect(viewer.code).toBe(2);
      expect(viewer.stderr).toContain("roles:");
    });
  },
);

describe.skipIf(BIN === "")(
  "startRun + toMatchLockfile with the real binary",
  { timeout: 60_000 },
  () => {
    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it("first run writes the lockfile and passes, a second run passes, a changed surface fails", async () => {
      vi.stubEnv("FASTASSERT_BIN", BIN);
      vi.stubEnv("CI", "");
      vi.stubEnv("GITHUB_ACTIONS", "");
      const root = realpathSync(tempDir("fa-e2e-run-"));
      const runOnce = async (scopes: string[]) => {
        const runId = await startRun(root);
        return matchLockfile(
          surface(() => v1.tenant(), { role: "default", authInfo: { scopes } }),
          {
            run: () => ({ runId, root }),
          },
        );
      };
      const first = await runOnce(["read"]);
      expect(first.pass, first.message()).toBe(true);
      expect(existsSync(join(root, "fastassert.lock"))).toBe(true);
      const second = await runOnce(["read"]);
      expect(second.pass, second.message()).toBe(true);
      const changed = await runOnce(["read", "write"]);
      expect(changed.pass).toBe(false);
      expect(changed.message()).toContain("lock --update");
    });
  },
);
