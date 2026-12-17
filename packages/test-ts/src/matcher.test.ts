import { realpathSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { matchLockfile } from "./matcher.js";
import { currentRun } from "./run.js";
import { VERSION, type CapturedSurface } from "./surface.js";
import { readLog, tempDir, writeFake, type FakeCall } from "../test/fake.js";

const HINT_START = "fastassert-mcp binary not found";

function captured(role = "viewer", description = "d"): CapturedSurface {
  return {
    kind: "fastassert.captured",
    role,
    view: "default",
    pages: {
      tools: [
        {
          tools: [
            { name: "echo", description, inputSchema: { type: "object" } },
          ],
        },
      ],
      prompts: [],
      resources: [],
      resourceTemplates: [],
    },
  };
}

function setup(fake: Record<string, string> = {}) {
  const root = tempDir();
  const binDir = tempDir();
  const log = join(binDir, "log.jsonl");
  vi.stubEnv("FASTASSERT_BIN", writeFake(binDir));
  vi.stubEnv("FAKE_LOG", log);
  for (const [k, v] of Object.entries(fake)) vi.stubEnv(k, v);
  const run = () => ({ runId: "run-1", root });
  const starts = () =>
    readLog(log).filter(
      (c: FakeCall) => c.phase === "start" && c.argv?.[0] !== "version",
    );
  return { root, log, run, starts };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("matchLockfile", () => {
  it("refuses anything that is not a surface() result", async () => {
    const { run } = setup();
    const r = await matchLockfile({ tools: [] }, { run });
    expect(r.pass).toBe(false);
    expect(r.message()).toContain("pass the result of surface(");
  });

  it("awaits a promise and reports its rejection", async () => {
    const { run } = setup();
    const r = await matchLockfile(
      Promise.reject(new Error("factory blew up")),
      { run },
    );
    expect(r.pass).toBe(false);
    expect(r.message()).toContain("factory blew up");
  });

  it("runs surface then audit in the project root, with the envelope on stdin", async () => {
    const { root, log, run, starts } = setup();
    const r = await matchLockfile(Promise.resolve(captured()), { run });
    expect(r.pass).toBe(true);
    const calls = starts();
    expect(calls.map((c) => c.argv)).toEqual([
      ["surface", "--stdin", "--role=viewer", "--view=default", "--write"],
      ["audit", "--surface-only", "--role=viewer"],
    ]);
    expect(calls.every((c) => c.cwd === realpathSync(root))).toBe(true);
    const surfaceEnd = readLog(log).find(
      (c) => c.phase === "end" && c.pid === calls[0]!.pid,
    );
    const env = JSON.parse(surfaceEnd!.stdin!) as Record<string, unknown>;
    expect(env.runId).toBe("run-1");
    expect(env.producer).toEqual({
      name: "@fastassert/mcp-test",
      version: VERSION,
    });
  });

  it("a role with a leading dash stays one --role= argument", async () => {
    const { run, starts } = setup();
    await matchLockfile(captured("-x"), { run });
    expect(starts()[0]!.argv).toContain("--role=-x");
  });

  it("audit exit 1: fails with audit's output and the lock --update hint", async () => {
    const out = 'fastassert.lock: changed\n  tool "x" added';
    const { run } = setup({
      FAKE_EXIT: '{"audit":1}',
      FAKE_STDOUT: JSON.stringify({ audit: out }),
    });
    const r = await matchLockfile(captured(), { run });
    expect(r.pass).toBe(false);
    expect(r.message()).toContain(out);
    expect(r.message()).toContain("npx fastassert lock --update");
  });

  it("audit exit 2 with stderr only: shows stderr, no lock --update hint", async () => {
    const err =
      'roles "viewer", "admin" have no order: add roles: [lowest, ..., highest] to fastassert.yaml';
    const { run } = setup({
      FAKE_EXIT: '{"audit":2}',
      FAKE_STDERR: JSON.stringify({ audit: err }),
    });
    const r = await matchLockfile(captured(), { run });
    expect(r.pass).toBe(false);
    expect(r.message()).toContain(err);
    expect(r.message()).not.toContain("lock --update");
  });

  it("surface exit 2: fails with its stderr and audit is not run", async () => {
    const { run, starts } = setup({
      FAKE_EXIT: '{"surface":2}',
      FAKE_STDERR: '{"surface":"bad envelope"}',
    });
    const r = await matchLockfile(captured(), { run });
    expect(r.pass).toBe(false);
    expect(r.message()).toContain("bad envelope");
    expect(starts().map((c) => c.argv![0])).toEqual(["surface"]);
  });

  it("surface exits without reading a large envelope: fails with the exit, no throw", async () => {
    const { run } = setup({ FAKE_EXIT: '{"surface":2}', FAKE_NO_READ: "1" });
    const r = await matchLockfile(captured("viewer", "y".repeat(200_000)), {
      run,
    });
    expect(r.pass).toBe(false);
    expect(r.message()).toContain("exit 2");
  });

  it("surface times out: fails with the timeout and the lock is released", async () => {
    const { root, run } = setup({ FAKE_SLEEP: '{"surface":60000}' });
    const r = await matchLockfile(captured(), { run, timeoutMs: 200 });
    expect(r.pass).toBe(false);
    expect(r.message()).toContain("timed out");
    const { existsSync } = await import("node:fs");
    expect(existsSync(join(root, ".fastassert", "helper.lock"))).toBe(false);
  });

  it("a missing binary fails with the install hint, never passes", async () => {
    const { run } = setup();
    vi.stubEnv("FASTASSERT_BIN", "/nonexistent/fastassert");
    const r = await matchLockfile(captured(), { run });
    expect(r.pass).toBe(false);
    expect(r.message()).toContain(HINT_START);
  });

  it("no global setup: fails with the config lines", async () => {
    setup();
    const r = await matchLockfile(captured(), { run: () => currentRun({}) });
    expect(r.pass).toBe(false);
    expect(r.message()).toContain("@fastassert/mcp-test/vitest/global");
  });

  it("escapes control characters in the binary's output", async () => {
    const ESC = String.fromCharCode(0x1b);
    const { run } = setup({
      FAKE_EXIT: '{"audit":1}',
      FAKE_STDOUT: JSON.stringify({ audit: ESC + "[2J" }),
    });
    const r = await matchLockfile(captured(), { run });
    expect(r.message()).not.toContain(ESC);
  });
});

describe("matchLockfile negated", () => {
  it(".not is refused: reported as a failure, nothing runs", async () => {
    const { run, starts } = setup();
    const r = await matchLockfile(captured(), { run, isNot: true });
    expect(r.pass).toBe(true);
    expect(r.message()).toContain("cannot be negated");
    expect(starts()).toEqual([]);
  });
});
