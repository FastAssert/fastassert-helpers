import { findBinary, runBinary, type RunResult } from "./binary.js";
import { withLock } from "./lock.js";
import { currentRun } from "./run.js";
import { buildEnvelope, VERSION, type CapturedSurface } from "./surface.js";
import { escapeForMessage } from "./text.js";

export type MatchResult = { pass: boolean; message: () => string };

const PRODUCER = { name: "@fastassert/mcp-test", version: VERSION };
const BINARY_TIMEOUT_MS = 60_000;
const MESSAGE_MAX = 65_536;

const fail = (text: string): MatchResult => ({
  pass: false,
  message: () => escapeForMessage(text, MESSAGE_MAX),
});

const isCaptured = (x: unknown): x is CapturedSurface =>
  typeof x === "object" &&
  x !== null &&
  (x as CapturedSurface).kind === "fastassert.captured";

const isThenable = (x: unknown): x is PromiseLike<unknown> =>
  typeof x === "object" &&
  x !== null &&
  typeof (x as PromiseLike<unknown>).then === "function";

function output(r: RunResult): string {
  return [r.stdout, r.stderr].filter((s) => s.trim() !== "").join("\n");
}

function describeExit(cmd: string, r: RunResult, timeoutMs: number): string {
  if (r.timedOut) return `fastassert ${cmd} timed out after ${timeoutMs} ms`;
  if (r.spawnError)
    return `fastassert ${cmd} could not start (${r.spawnError})`;
  return `fastassert ${cmd} failed (exit ${r.code ?? r.signal})`;
}

/**
 * The runner-neutral body of `toMatchLockfile()` (R19). Writes the surface
 * with `fastassert surface --stdin --write`, then lets
 * `fastassert audit --surface-only` give the verdict. Never throws and never
 * passes on an error: anything that goes wrong is `pass: false`.
 */
export async function matchLockfile(
  received: unknown,
  deps: {
    run?: () => { runId: string; root: string };
    timeoutMs?: number;
    lockWaitMs?: number;
    /** `.not.toMatchLockfile()`: refused, since every error is `pass: false`. */
    isNot?: boolean;
  } = {},
): Promise<MatchResult> {
  if (deps.isNot) {
    // pass: true under .not makes the runner report a failure.
    return {
      pass: true,
      message: () => "toMatchLockfile() cannot be negated; use it without .not",
    };
  }
  const timeoutMs = deps.timeoutMs ?? BINARY_TIMEOUT_MS;
  try {
    const value = isThenable(received) ? await received : received;
    if (!isCaptured(value)) {
      return fail(
        "toMatchLockfile(): pass the result of surface(...) to expect()",
      );
    }
    const { runId, root } = (deps.run ?? currentRun)();
    const bin = await findBinary(root);
    const envelope = buildEnvelope(value, runId, PRODUCER);
    const role = `--role=${value.role}`;
    return await withLock(
      root,
      async () => {
        const s = await runBinary(
          bin,
          ["surface", "--stdin", role, `--view=${value.view}`, "--write"],
          {
            cwd: root,
            stdin: envelope,
            timeoutMs,
          },
        );
        if (s.timedOut || s.spawnError || s.code !== 0) {
          return fail(
            [describeExit("surface", s, timeoutMs), output(s)]
              .filter(Boolean)
              .join("\n"),
          );
        }
        const a = await runBinary(bin, ["audit", "--surface-only", role], {
          cwd: root,
          timeoutMs,
        });
        if (!a.timedOut && !a.spawnError && a.code === 0) {
          return {
            pass: true,
            message: () => `role ${value.role} matches fastassert.lock`,
          };
        }
        const lines = [describeExit("audit", a, timeoutMs), output(a)];
        if (a.code === 1) {
          lines.push(
            "If the change is intended, run: npx fastassert lock --update (then commit fastassert.lock)",
          );
        }
        return fail(lines.filter(Boolean).join("\n"));
      },
      deps.lockWaitMs === undefined ? {} : { waitMs: deps.lockWaitMs },
    );
  } catch (e) {
    return fail(String((e as Error)?.message ?? e));
  }
}
