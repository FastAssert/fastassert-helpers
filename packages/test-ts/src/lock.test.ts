import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { withLock } from "./lock.js";
import { tempDir } from "../test/fake.js";

const lockDir = (root: string) => join(root, ".fastassert", "helper.lock");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("withLock", () => {
  it("runs concurrent callers one after another", async () => {
    const root = tempDir();
    const spans: [number, number][] = [];
    const job = async () => {
      const start = Date.now();
      await sleep(60);
      spans.push([start, Date.now()]);
    };
    await Promise.all([
      withLock(root, job, { pollMs: 5 }),
      withLock(root, job, { pollMs: 5 }),
    ]);
    spans.sort((a, b) => a[0] - b[0]);
    expect(spans[1]![0]).toBeGreaterThanOrEqual(spans[0]![1]);
    expect(existsSync(lockDir(root))).toBe(false);
  });

  it("creates .fastassert when missing and returns fn's value", async () => {
    const root = tempDir();
    await expect(withLock(root, async () => 42)).resolves.toBe(42);
    expect(existsSync(join(root, ".fastassert"))).toBe(true);
  });

  it("releases the lock when fn throws", async () => {
    const root = tempDir();
    await expect(
      withLock(root, async () => {
        throw new Error("inside");
      }),
    ).rejects.toThrow("inside");
    expect(existsSync(lockDir(root))).toBe(false);
  });

  it("a lock held by a live process is waited for, then refused", async () => {
    const root = tempDir();
    mkdirSync(lockDir(root), { recursive: true });
    writeFileSync(join(lockDir(root), "pid"), String(process.pid));
    await expect(
      withLock(root, async () => 1, { waitMs: 100, pollMs: 10 }),
    ).rejects.toThrow(
      "another fastassert helper holds .fastassert/helper.lock",
    );
    expect(existsSync(lockDir(root))).toBe(true);
  });

  it("an empty helper.lock is never one of ours (a lock is born with its pid), so it is taken over", async () => {
    const root = tempDir();
    mkdirSync(lockDir(root), { recursive: true });
    await expect(
      withLock(root, async () => 1, { waitMs: 100, pollMs: 10 }),
    ).resolves.toBe(1);
  });

  it("a lock carries its holder's pid and a token", async () => {
    const root = tempDir();
    const content = await withLock(root, async () =>
      readFileSync(join(lockDir(root), "pid"), "utf8"),
    );
    expect(content).toMatch(new RegExp("^" + process.pid + " [0-9a-f-]{36}$"));
  });

  it("does not remove a lock it no longer owns", async () => {
    const root = tempDir();
    await withLock(root, async () => {
      rmSync(lockDir(root), { recursive: true });
      mkdirSync(lockDir(root));
      writeFileSync(join(lockDir(root), "pid"), "999999 someone-else");
    });
    expect(readFileSync(join(lockDir(root), "pid"), "utf8")).toBe(
      "999999 someone-else",
    );
  });

  it("a lock whose holder is dead is broken and fn runs", async () => {
    const root = tempDir();
    const child = spawnSync(process.execPath, [
      "-e",
      "process.stdout.write(String(process.pid))",
    ]);
    const deadPid = Number(child.stdout.toString());
    mkdirSync(lockDir(root), { recursive: true });
    writeFileSync(join(lockDir(root), "pid"), String(deadPid));
    await expect(
      withLock(root, async () => "ran", { waitMs: 1000, pollMs: 10 }),
    ).resolves.toBe("ran");
    expect(readdirSync(join(root, ".fastassert"))).toEqual([]);
  });

  it("refuses a symlinked .fastassert and leaves the target untouched", async () => {
    const root = tempDir();
    const target = tempDir();
    writeFileSync(join(target, "keep.txt"), "x");
    symlinkSync(target, join(root, ".fastassert"));
    await expect(withLock(root, async () => 1)).rejects.toThrow(".fastassert");
    expect(readdirSync(target)).toEqual(["keep.txt"]);
  });

  it("refuses .fastassert as a regular file", async () => {
    const root = tempDir();
    writeFileSync(join(root, ".fastassert"), "x");
    await expect(withLock(root, async () => 1)).rejects.toThrow(".fastassert");
  });
});
