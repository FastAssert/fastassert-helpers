import { spawn } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { join } from "node:path";
import { escapeForMessage } from "./text.js";

type Env = Readonly<Record<string, string | undefined>>;

/** A failure the helper reports to the test author (never a pass). */
export class HelperError extends Error {
  override name = "HelperError";
}

export const INSTALL_HINT =
  'fastassert-mcp binary not found (or a different "fastassert" was found). Install it with: npm i -D fastassert @fastassert/mcp-test';

const OUTPUT_CAP = 1024 * 1024;
const KILL_AFTER_MS = 2000;
const EXIT_GRACE_MS = 500;
const VERSION_TIMEOUT_MS = 10_000;

function fileIsExecutable(p: string): boolean {
  try {
    accessSync(p, constants.X_OK);
    // Following a symlink is fine: npm's .bin entries are symlinks.
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

/**
 * Which `fastassert` binary the helper runs (spec, "Test helpers" — Which binary, R9):
 * `$FASTASSERT_BIN` when it is set and not blank (ASCII whitespace only), then
 * `<root>/node_modules/.bin/fastassert`, then `fastassert` on `PATH`.
 * The planned GitHub Action (v0.1.x) will set `$FASTASSERT_BIN` to the binary it verified.
 */
export function resolveBinary(
  env: Env = process.env,
  root: string = process.cwd(),
  exists: (p: string) => boolean = fileIsExecutable,
): string {
  const bin = env.FASTASSERT_BIN;
  if (bin !== undefined && !/^[ \t\n\r\f\v]*$/.test(bin)) return bin;
  const local = join(root, "node_modules", ".bin", "fastassert");
  return exists(local) ? local : "fastassert";
}

export type RunResult = {
  code: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** The spawn error code (ENOENT, EACCES, …) when the binary could not start. */
  spawnError?: string;
};

/** Collects a stream, keeping at most OUTPUT_CAP bytes. */
function capped() {
  const chunks: Buffer[] = [];
  let size = 0;
  let cut = false;
  return {
    push(b: Buffer) {
      if (size >= OUTPUT_CAP) {
        cut = true;
        return;
      }
      const room = OUTPUT_CAP - size;
      if (b.length > room) {
        cut = true;
        b = b.subarray(0, room);
      }
      chunks.push(b);
      size += b.length;
    },
    text() {
      const s = Buffer.concat(chunks).toString("utf8");
      return cut ? s + "\n[output cut]" : s;
    },
  };
}

/**
 * Runs the binary without a shell. Never rejects: a spawn failure, a timeout
 * or a broken stdin pipe all come back in the result.
 */
export function runBinary(
  bin: string,
  args: readonly string[],
  opts: { cwd: string; stdin?: string; timeoutMs: number; env?: Env },
): Promise<RunResult> {
  return new Promise((resolve) => {
    const out = capped();
    const err = capped();
    let timedOut = false;
    let settled = false;
    let killTimer: NodeJS.Timeout | undefined;
    const child = spawn(bin, [...args], {
      cwd: opts.cwd,
      // cli#109: the CLI colours output in CI even when piped; escape codes
      // must never reach a failure message. The caller's env is not mutated.
      // Never pass --color here: `--color always` beats NO_COLOR in the CLI.
      env: { ...(opts.env ?? process.env), NO_COLOR: "1" } as NodeJS.ProcessEnv,
      shell: false,
      stdio: ["pipe", "pipe", "pipe"],
    });
    const termTimer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      killTimer = setTimeout(() => child.kill("SIGKILL"), KILL_AFTER_MS);
    }, opts.timeoutMs);
    const finish = (r: Omit<RunResult, "stdout" | "stderr" | "timedOut">) => {
      if (settled) return;
      settled = true;
      clearTimeout(termTimer);
      clearTimeout(killTimer);
      resolve({ ...r, stdout: out.text(), stderr: err.text(), timedOut });
    };
    child.stdout.on("data", (b: Buffer) => out.push(b));
    child.stderr.on("data", (b: Buffer) => err.push(b));
    // EPIPE when the binary exits before reading stdin: the exit code tells the story.
    child.stdin.on("error", () => {});
    child.on("error", (e: NodeJS.ErrnoException) =>
      finish({
        code: null,
        signal: null,
        spawnError: e.code ?? "spawn failed",
      }),
    );
    child.on("close", (code, signal) => finish({ code, signal }));
    // A descendant can keep stdout/stderr open after the binary exits; 'close'
    // would then never fire. Give the pipes a moment, then stop reading.
    child.on("exit", (code, signal) => {
      setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
        finish({ code, signal });
      }, EXIT_GRACE_MS).unref();
    });
    if (opts.stdin !== undefined) child.stdin.end(opts.stdin);
    else child.stdin.end();
  });
}

function failure(cause: string): HelperError {
  return new HelperError(INSTALL_HINT + "\n" + escapeForMessage(cause, 512));
}

function causeOf(bin: string, r: RunResult): string | undefined {
  if (r.spawnError === "ENOENT") return `tried ${bin}: not found`;
  if (r.spawnError === "EACCES") return `tried ${bin}: not executable`;
  if (r.spawnError) return `tried ${bin}: ${r.spawnError}`;
  if (r.timedOut) return `tried ${bin}: version --json timed out`;
  if (r.code !== 0) return `tried ${bin}: exit ${r.code ?? r.signal}`;
  let parsed: unknown;
  try {
    parsed = JSON.parse(r.stdout);
  } catch {
    return `tried ${bin}: version --json output is not JSON`;
  }
  const product = (parsed as { product?: unknown } | null)?.product;
  if (product !== "fastassert-mcp")
    return `tried ${bin}: product ${JSON.stringify(product)}`;
  return undefined;
}

const found = new Map<string, Promise<string>>();

/**
 * Resolves the binary and checks that `<bin> version --json` names the
 * fastassert-mcp product. A good answer is cached per root and binary; a
 * failure is not, so a fixed install is picked up by the next assertion.
 */
export function findBinary(
  root: string,
  opts: { timeoutMs?: number; env?: Env } = {},
): Promise<string> {
  const env = opts.env ?? process.env;
  const bin = resolveBinary(env, root);
  const key = root + "\0" + bin;
  const hit = found.get(key);
  if (hit) return hit;
  const p = runBinary(bin, ["version", "--json"], {
    cwd: root,
    env,
    timeoutMs: opts.timeoutMs ?? VERSION_TIMEOUT_MS,
  }).then((r) => {
    const cause = causeOf(bin, r);
    if (cause !== undefined) {
      found.delete(key);
      throw failure(cause);
    }
    return bin;
  });
  found.set(key, p);
  return p;
}
