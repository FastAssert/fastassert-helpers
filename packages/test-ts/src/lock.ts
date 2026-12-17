import { randomUUID } from "node:crypto";
import {
  lstat,
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { HelperError } from "./binary.js";

const errCode = (e: unknown) => (e as NodeJS.ErrnoException | undefined)?.code;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Returns `<root>/.fastassert`, creating it if missing. A symlink or a
 * non-directory there is refused, never followed, created through or removed.
 */
export async function fastassertDir(root: string): Promise<string> {
  const dir = join(root, ".fastassert");
  for (;;) {
    try {
      const st = await lstat(dir);
      if (st.isSymbolicLink() || !st.isDirectory()) {
        throw new HelperError(
          `${dir} is not a real directory (a symlink or file there is never followed or cleared); remove it and run the tests again`,
        );
      }
      return dir;
    } catch (e) {
      if (errCode(e) !== "ENOENT") throw e;
    }
    try {
      await mkdir(dir);
      return dir;
    } catch (e) {
      if (errCode(e) !== "EEXIST") throw e; // made by another worker: check it again
    }
  }
}

/** The holder's pid, or undefined when the file is missing, empty or not a number. */
async function holderPid(lockPath: string): Promise<number | undefined> {
  let text: string;
  try {
    text = await readFile(join(lockPath, "pid"), "utf8");
  } catch {
    return undefined;
  }
  const m = /^([0-9]{1,10})(?: |$)/.exec(text);
  return m ? Number(m[1]) : undefined;
}

/** Stale only when the pid parses and that process is gone (ESRCH). */
function isDead(pid: number): boolean {
  if (pid === 0) return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch (e) {
    return errCode(e) === "ESRCH";
  }
}

/**
 * Moves a dead holder's lock aside under a unique name, so only one waiter
 * wins, then removes it. If what was moved is no longer the dead
 * holder's lock, it is put back.
 */
async function breakLock(
  dir: string,
  lockPath: string,
  deadPid: number,
): Promise<void> {
  const aside = join(dir, `helper.lock.stale-${process.pid}-${randomUUID()}`);
  try {
    await rename(lockPath, aside);
  } catch {
    return; // another waiter moved it first
  }
  if ((await holderPid(aside)) !== deadPid) {
    await rename(aside, lockPath).catch(() => {});
    return;
  }
  await rm(aside, { recursive: true, force: true });
}

/**
 * Runs `fn` while holding `<root>/.fastassert/helper.lock` (C5): `audit`'s
 * local write path has no file lock of its own, so two workers writing
 * different roles at once could lose one.
 *
 * A lock is born complete: the holder's `<pid> <token>` is written into a
 * temporary directory that is then renamed to `helper.lock`. The rename fails
 * while another lock exists (a lock is never empty), so there is no window
 * with a lock but no pid. On release, the lock is removed only if it still
 * carries this holder's token.
 */
export async function withLock<T>(
  root: string,
  fn: () => Promise<T>,
  opts: { waitMs?: number; pollMs?: number } = {},
): Promise<T> {
  const waitMs = opts.waitMs ?? 150_000;
  const pollMs = opts.pollMs ?? 50;
  const dir = await fastassertDir(root);
  const lockPath = join(dir, "helper.lock");
  const token = `${process.pid} ${randomUUID()}`;
  const fresh = join(dir, `helper.lock.new-${randomUUID()}`);
  await mkdir(fresh);
  try {
    await writeFile(join(fresh, "pid"), token);
    const deadline = Date.now() + waitMs;
    for (;;) {
      try {
        await rename(fresh, lockPath);
        break;
      } catch (e) {
        if (errCode(e) !== "ENOTEMPTY" && errCode(e) !== "EEXIST") throw e;
      }
      const pid = await holderPid(lockPath);
      if (pid !== undefined && isDead(pid)) {
        await breakLock(dir, lockPath, pid);
        continue;
      }
      if (Date.now() >= deadline) {
        throw new HelperError(
          `another fastassert helper holds .fastassert/helper.lock (waited ${Math.round(waitMs / 1000)} s); if no test run is active, delete ${lockPath}`,
        );
      }
      await sleep(pollMs);
    }
  } finally {
    await rm(fresh, { recursive: true, force: true });
  }
  try {
    return await fn();
  } finally {
    const now = await readFile(join(lockPath, "pid"), "utf8").catch(() => "");
    if (now === token) await rm(lockPath, { recursive: true, force: true });
  }
}
