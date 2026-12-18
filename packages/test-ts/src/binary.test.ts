import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { HelperError, findBinary, resolveBinary, runBinary } from "./binary.js";
import { readLog, tempDir, writeFake } from "../test/fake.js";

const HINT =
  'fastassert-mcp binary not found (or a different "fastassert" was found). Install it with: npm i -D fastassert @fastassert/mcp-test';
const never = () => false;

// Spec, "Test helpers" — Which binary (R9): $FASTASSERT_BIN when set and not blank,
// then <root>/node_modules/.bin/fastassert, then `fastassert` on PATH.
// A blank value (ASCII whitespace only) must never become the command to run.
describe("resolveBinary", () => {
  it.each([
    [{ FASTASSERT_BIN: "/opt/fa/fastassert" }, "/opt/fa/fastassert"],
    [{}, "fastassert"],
    [{ FASTASSERT_BIN: "" }, "fastassert"],
    [{ FASTASSERT_BIN: "   " }, "fastassert"],
    [{ FASTASSERT_BIN: " /x " }, " /x "],
    // "blank" is ASCII whitespace only, the same set in the Python helper
    [{ FASTASSERT_BIN: "\t\n\r\f\v " }, "fastassert"],
    [{ FASTASSERT_BIN: "\ufeff" }, "\ufeff"],
    [{ FASTASSERT_BIN: "\x85" }, "\x85"],
    [{ FASTASSERT_BIN: "\x1f" }, "\x1f"],
  ])("%j -> %s", (env, want) => {
    expect(resolveBinary(env, "/proj", never)).toBe(want);
  });

  const local = join("/proj", "node_modules", ".bin", "fastassert");
  const onlyLocal = (p: string) => p === local;

  it("FASTASSERT_BIN wins over an existing node_modules/.bin", () => {
    expect(
      resolveBinary({ FASTASSERT_BIN: "/opt/x" }, "/proj", onlyLocal),
    ).toBe("/opt/x");
  });
  it("blank FASTASSERT_BIN falls through to node_modules/.bin", () => {
    expect(resolveBinary({ FASTASSERT_BIN: " " }, "/proj", onlyLocal)).toBe(
      local,
    );
  });
  it("neither gives fastassert on PATH", () => {
    expect(resolveBinary({}, "/proj", never)).toBe("fastassert");
  });
});

function setup(extra: Record<string, string> = {}) {
  const dir = tempDir();
  const bin = writeFake(dir);
  const log = join(dir, "log.jsonl");
  const env = { ...process.env, FASTASSERT_BIN: bin, FAKE_LOG: log, ...extra };
  return { dir, bin, log, env };
}
const calledVersion = (log: string) =>
  readLog(log).some(
    (c) => c.phase === "start" && c.argv?.join(" ") === "version --json",
  );

describe("findBinary", () => {
  it("accepts the fastassert-mcp product", async () => {
    const { dir, bin, env } = setup();
    await expect(findBinary(dir, { env })).resolves.toBe(bin);
  });

  it.each([
    [
      "legacy product",
      { FAKE_PRODUCT_JSON: '{"product":"fastassert","version":"3.2.0"}' },
      'product "fastassert"',
    ],
    ["not json", { FAKE_PRODUCT_JSON: "not json" }, "not JSON"],
    [
      "product on stderr only",
      {
        FAKE_STDOUT: '{"version":""}',
        FAKE_STDERR: '{"version":"{\\"product\\":\\"fastassert-mcp\\"}"}',
      },
      "not JSON",
    ],
    ["exit 1", { FAKE_EXIT: '{"version":1}' }, "exit 1"],
    ["hangs", { FAKE_SLEEP: '{"version":60000}' }, "timed out"],
  ])(
    "%s -> install hint with the cause, after running version --json",
    async (_n, extra, cause) => {
      const { dir, log, env } = setup(extra as Record<string, string>);
      // Only the hanging binary gets a limit, long enough for the fake to start and log under load
      // (it sleeps 60 s); the others answer at once and keep the production limit. A shared 300 ms
      // limit failed as "timed out" on a loaded machine (2026-12-18).
      const opts = cause === "timed out" ? { env, timeoutMs: 1500 } : { env };
      const err = await findBinary(dir, opts).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(HelperError);
      expect((err as Error).message.startsWith(HINT)).toBe(true);
      expect((err as Error).message).toContain(cause);
      expect(calledVersion(log)).toBe(true);
    },
  );

  it("a FASTASSERT_BIN that is not executable -> hint with 'not executable'", async () => {
    const dir = tempDir();
    const bin = writeFake(dir, "fastassert", false);
    const err = await findBinary(dir, {
      env: { ...process.env, FASTASSERT_BIN: bin },
    }).catch((e: unknown) => e);
    expect((err as Error).message.startsWith(HINT)).toBe(true);
    expect((err as Error).message).toContain("not executable");
  });

  it("R9: a legacy binary on PATH is refused", async () => {
    const dir = tempDir();
    const pathDir = join(dir, "bin");
    mkdirSync(pathDir);
    writeFake(pathDir);
    const log = join(dir, "log.jsonl");
    const env = {
      PATH: pathDir,
      FAKE_LOG: log,
      FAKE_PRODUCT_JSON: '{"product":"fastassert","version":"3.2.0"}',
    };
    const err = await findBinary(dir, { env }).catch((e: unknown) => e);
    expect((err as Error).message.startsWith(HINT)).toBe(true);
    expect(calledVersion(log)).toBe(true);
  });

  it("uses <root>/node_modules/.bin/fastassert when FASTASSERT_BIN is unset", async () => {
    const dir = tempDir();
    const binDir = join(dir, "node_modules", ".bin");
    mkdirSync(binDir, { recursive: true });
    const bin = writeFake(binDir);
    await expect(
      findBinary(dir, { env: { PATH: "/nonexistent" } }),
    ).resolves.toBe(bin);
  });

  it("a cause from the binary is escaped", async () => {
    const { dir, env } = setup({
      FAKE_PRODUCT_JSON: '{"product":"evil\\u001b[31m"}',
    });
    const err = await findBinary(dir, { env }).catch((e: unknown) => e);
    expect((err as Error).message).not.toContain("\u001b");
    expect((err as Error).message).toContain("\\u001b");
  });
});

describe("runBinary", () => {
  it("caps a stdout flood at 1 MiB and marks the cut", async () => {
    const { dir, bin, env } = setup({ FAKE_FLOOD: String(2 * 1024 * 1024) });
    const r = await runBinary(bin, ["surface"], {
      cwd: dir,
      timeoutMs: 10_000,
      env,
    });
    expect(r.code).toBe(0);
    expect(r.stdout.length).toBeLessThanOrEqual(1024 * 1024 + 16);
    expect(r.stdout.endsWith("[output cut]")).toBe(true);
  });

  it("times out with SIGTERM", async () => {
    const { dir, bin, env } = setup({ FAKE_SLEEP: '{"surface":60000}' });
    const t0 = Date.now();
    const r = await runBinary(bin, ["surface"], {
      cwd: dir,
      timeoutMs: 200,
      env,
    });
    expect(r.timedOut).toBe(true);
    expect(Date.now() - t0).toBeLessThan(1500);
  });

  it("escalates to SIGKILL when SIGTERM is ignored", async () => {
    const { dir, bin, env, log } = setup({
      FAKE_SLEEP: '{"surface":60000}',
      FAKE_IGNORE_TERM: "1",
    });
    const t0 = Date.now();
    // 1000 ms, not less: the fake must install its SIGTERM handler before the limit fires, or
    // SIGTERM ends it and the escalation is never exercised (failed 3 in 14 under load at 200 ms).
    const r = await runBinary(bin, ["surface"], {
      cwd: dir,
      timeoutMs: 1000,
      env,
    });
    expect(r.timedOut).toBe(true);
    expect(r.signal).toBe("SIGKILL");
    expect(Date.now() - t0).toBeLessThan(1000 + 2500 + 500);
    expect(readLog(log).some((c) => c.phase === "start")).toBe(true);
  }, 10_000);

  it("a binary that exits before reading a 1 MiB stdin -> its exit code, no throw (EPIPE)", async () => {
    const { dir, bin, env } = setup({
      FAKE_NO_READ: "1",
      FAKE_EXIT: '{"surface":2}',
    });
    const r = await runBinary(bin, ["surface", "--stdin"], {
      cwd: dir,
      timeoutMs: 10_000,
      env,
      stdin: "x".repeat(1024 * 1024),
    });
    expect(r.code).toBe(2);
    expect(r.timedOut).toBe(false);
  });

  it("passes stdin, args and cwd through, never via a shell", async () => {
    const { dir, bin, env, log } = setup();
    const r = await runBinary(bin, ["surface", "--role=a;echo pwned"], {
      cwd: dir,
      timeoutMs: 10_000,
      env,
      stdin: "{}",
    });
    expect(r.code).toBe(0);
    const calls = readLog(log);
    expect(calls[0]?.argv).toEqual(["surface", "--role=a;echo pwned"]);
    expect(calls[0]?.cwd).toBe(realCwd(dir));
    expect(calls[1]?.stdin).toBe("{}");
  });
});

// cli#109: the CLI colours output in CI even when piped; NO_COLOR turns it
// off, so failure messages never hold escape codes.
describe("runBinary colour", () => {
  const cases: [string, string | undefined][] = [
    ["unset", undefined],
    ["empty", ""],
    ["0", "0"],
  ];
  for (const [name, value] of cases) {
    it(`spawns with NO_COLOR=1 when the caller's NO_COLOR is ${name}`, async () => {
      const s = setup({
        FAKE_ENV_KEYS: "NO_COLOR,FA_PASSED",
        FA_PASSED: "kept",
      });
      const { dir, bin, log } = s;
      const env: NodeJS.ProcessEnv = s.env;
      if (value === undefined) delete env.NO_COLOR;
      else env.NO_COLOR = value;
      const before = { ...env };
      const r = await runBinary(bin, ["surface"], {
        cwd: dir,
        timeoutMs: 10_000,
        env,
      });
      expect(r.code).toBe(0);
      const start = readLog(log).find((c) => c.phase === "start");
      expect(start?.env).toEqual({ NO_COLOR: "1", FA_PASSED: "kept" });
      expect(env).toEqual(before);
      expect("NO_COLOR" in env).toBe(value !== undefined);
    });
  }

  it("without an env option uses process.env plus NO_COLOR=1, and leaves process.env alone", async () => {
    const { dir, bin, log } = setup();
    const saved = { ...process.env };
    process.env.FAKE_LOG = log;
    process.env.FAKE_ENV_KEYS = "NO_COLOR,FAKE_LOG";
    delete process.env.NO_COLOR;
    try {
      const r = await runBinary(bin, ["surface"], {
        cwd: dir,
        timeoutMs: 10_000,
      });
      expect(r.code).toBe(0);
      expect(process.env.NO_COLOR).toBeUndefined();
    } finally {
      for (const k of Object.keys(process.env))
        if (!(k in saved)) delete process.env[k];
      Object.assign(process.env, saved);
    }
    const start = readLog(log).find((c) => c.phase === "start");
    expect(start?.env).toEqual({ NO_COLOR: "1", FAKE_LOG: log });
  });
});

// macOS temp dirs live under /var -> /private/var; the child sees the real path.
function realCwd(p: string): string {
  return realpathSync(p);
}

describe("runBinary and descendants", () => {
  it("returns soon after the binary exits even if a descendant keeps its pipes open", async () => {
    const { dir, bin, env, log } = setup({ FAKE_GRANDCHILD: "1" });
    const t0 = Date.now();
    const r = await runBinary(bin, ["surface"], {
      cwd: dir,
      timeoutMs: 10_000,
      env,
    });
    expect(r.code).toBe(0);
    expect(Date.now() - t0).toBeLessThan(4000);
    for (const c of readLog(log))
      if (c.phase === "grandchild") process.kill(c.pid, "SIGKILL");
  }, 10_000);
});
