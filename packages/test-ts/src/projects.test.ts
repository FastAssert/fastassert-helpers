// Runs the fixture projects in test/projects with the real runners (vitest,
// Jest) and tsc, against the built package (dist/), with the fake binary.
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { readLog, tempDir, writeFake, type FakeCall } from "../test/fake.js";

const pkg = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const nm = join(pkg, "node_modules");

/** Copies a fixture project to a temp dir with a real node_modules of links. */
function project(name: string): string {
  const dir = realpathSync(tempDir("fa-proj-"));
  cpSync(join(pkg, "test", "projects", name), dir, { recursive: true });
  mkdirSync(join(dir, "node_modules", "@fastassert"), { recursive: true });
  for (const dep of ["vitest", "jest", "@modelcontextprotocol", "@types"]) {
    symlinkSync(join(nm, dep), join(dir, "node_modules", dep));
  }
  symlinkSync(pkg, join(dir, "node_modules", "@fastassert", "mcp-test"));
  return dir;
}

/** The child env: no inherited vitest or run state, CI off, the fake binary. */
function childEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (
      !k.startsWith("VITEST") &&
      !k.startsWith("FASTASSERT_") &&
      k !== "NODE_ENV"
    )
      env[k] = v;
  }
  return { ...env, CI: "", ...extra };
}

function fakeBinary(extra: Record<string, string> = {}) {
  const binDir = tempDir();
  const log = join(binDir, "log.jsonl");
  return {
    log,
    env: { FASTASSERT_BIN: writeFake(binDir), FAKE_LOG: log, ...extra },
  };
}

const work = (log: string) =>
  readLog(log).filter((c) => c.argv?.[0] !== "version");
const roleOf = (c: FakeCall) =>
  c.argv?.find((a) => a.startsWith("--role="))?.slice(7);

beforeAll(() => {
  if (
    !existsSync(join(pkg, "dist", "vitest.js")) ||
    !existsSync(join(pkg, "dist", "cjs", "jest-setup.js"))
  ) {
    throw new Error(
      "build first: npm run build && npm run build:cjs (npm run check does both)",
    );
  }
});

describe("fixture projects", { timeout: 120_000 }, () => {
  it("vitest: two files, three roles; one failing role does not hide the others (R1)", () => {
    const dir = project("vitest");
    const fake = fakeBinary({ FAKE_EXIT: '{"audit:viewer":1}' });
    const report = join(dir, "report.json");
    const r = spawnSync(
      process.execPath,
      [
        join(nm, "vitest", "vitest.mjs"),
        "run",
        "--root",
        dir,
        "--reporter=json",
        "--outputFile",
        report,
      ],
      { cwd: dir, env: childEnv(fake.env), encoding: "utf8" },
    );
    expect(r.status, r.stderr).toBe(1);
    const json = JSON.parse(readFileSync(report, "utf8")) as {
      numFailedTests: number;
      numPassedTests: number;
    };
    expect([json.numFailedTests, json.numPassedTests]).toEqual([1, 2]);

    const calls = work(fake.log);
    const starts = calls.filter((c) => c.phase === "start");
    expect(starts).toHaveLength(6);
    expect(new Set(starts.map(roleOf))).toEqual(
      new Set(["viewer", "admin", "ops"]),
    );
    expect(starts.every((c) => c.cwd === dir)).toBe(true);

    const marker = JSON.parse(
      readFileSync(join(dir, ".fastassert", "run.json"), "utf8"),
    ) as { runId: string };
    const runIds = calls
      .filter((c) => c.phase === "end" && c.stdin)
      .map((c) => (JSON.parse(c.stdin!) as { runId: string }).runId);
    expect(runIds).toHaveLength(3);
    expect(new Set(runIds)).toEqual(new Set([marker.runId]));

    // C5: one assertion's surface+audit pair never overlaps another's.
    const span = (role: string) => {
      const mine = calls.filter((c) => {
        const start = calls.find((s) => s.phase === "start" && s.pid === c.pid);
        return start !== undefined && roleOf(start) === role;
      });
      return [
        Math.min(...mine.map((c) => c.t)),
        Math.max(...mine.map((c) => c.t)),
      ] as const;
    };
    const spans = ["viewer", "admin", "ops"]
      .map(span)
      .sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < spans.length; i++)
      expect(spans[i]![0]).toBeGreaterThanOrEqual(spans[i - 1]![1]);
  });

  it("vitest: the project typechecks against the built package", () => {
    const dir = project("vitest");
    const r = spawnSync(
      process.execPath,
      [join(nm, "typescript", "bin", "tsc"), "-p", dir],
      {
        cwd: dir,
        encoding: "utf8",
      },
    );
    expect(r.status, r.stdout + r.stderr).toBe(0);
  });

  it("jest: the CJS preset project passes with one run ID", () => {
    const dir = project("jest-cjs");
    const fake = fakeBinary();
    const r = spawnSync(
      process.execPath,
      [join(nm, "jest", "bin", "jest.js"), "--rootDir", dir],
      {
        cwd: dir,
        env: childEnv(fake.env),
        encoding: "utf8",
      },
    );
    expect(r.status, r.stdout + r.stderr).toBe(0);
    const marker = JSON.parse(
      readFileSync(join(dir, ".fastassert", "run.json"), "utf8"),
    ) as { runId: string };
    const ends = work(fake.log).filter((c) => c.phase === "end" && c.stdin);
    expect(ends).toHaveLength(2);
    expect(
      new Set(
        ends.map((c) => (JSON.parse(c.stdin!) as { runId: string }).runId),
      ),
    ).toEqual(new Set([marker.runId]));
  });

  it("jest: TypeScript typing resolves under moduleResolution node10", () => {
    const dir = project("jest-ts-types");
    const r = spawnSync(
      process.execPath,
      [join(nm, "typescript", "bin", "tsc"), "-p", dir],
      {
        cwd: dir,
        encoding: "utf8",
      },
    );
    expect(r.status, r.stdout + r.stderr).toBe(0);
  });
});

describe("fixture projects (review fixes)", { timeout: 120_000 }, () => {
  it("jest: a project with its own globalSetup calls ours from it", () => {
    const dir = project("jest-own-setup");
    const fake = fakeBinary();
    const r = spawnSync(
      process.execPath,
      [join(nm, "jest", "bin", "jest.js"), "--rootDir", dir],
      {
        cwd: dir,
        env: childEnv(fake.env),
        encoding: "utf8",
      },
    );
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(existsSync(join(dir, ".fastassert", "run.json"))).toBe(true);
  });

  it("vitest: without globalSetup, an inherited run ID and root never stand in (C4)", () => {
    const dir = project("vitest-no-global");
    const fake = fakeBinary({
      FASTASSERT_RUN_ID: "run-1",
      FASTASSERT_ROOT: dir,
    });
    const report = join(dir, "report.json");
    const r = spawnSync(
      process.execPath,
      [
        join(nm, "vitest", "vitest.mjs"),
        "run",
        "--root",
        dir,
        "--reporter=json",
        "--outputFile",
        report,
      ],
      { cwd: dir, env: childEnv(fake.env), encoding: "utf8" },
    );
    expect(r.status).toBe(1);
    const json = JSON.parse(readFileSync(report, "utf8")) as {
      numFailedTests: number;
      numTotalTests: number;
      testResults: { assertionResults: { failureMessages: string[] }[] }[];
    };
    expect(json.numFailedTests).toBe(json.numTotalTests);
    const messages = json.testResults
      .flatMap((f) => f.assertionResults.flatMap((a) => a.failureMessages))
      .join("\n");
    expect(messages).toContain("the run was not set up");
    expect(work(fake.log).filter((c) => c.phase === "start")).toEqual([]);
  });
});
