import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const source = readFileSync(
  new URL("./fake-fastassert.mjs", import.meta.url),
  "utf8",
);

/** A fresh temp dir. */
export function tempDir(prefix = "fa-test-"): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

/**
 * Writes the fake binary as `<dir>/<name>`, starting with `#!<this node>` so it
 * runs even when PATH has no node. `executable: false` leaves it mode 0644.
 */
export function writeFake(
  dir: string,
  name = "fastassert",
  executable = true,
): string {
  const path = join(dir, name);
  writeFileSync(path, "#!" + process.execPath + "\n" + source);
  chmodSync(path, executable ? 0o755 : 0o644);
  return path;
}

export type FakeCall = {
  phase: "start" | "end" | "grandchild";
  pid: number;
  argv?: string[];
  cwd?: string;
  t: number;
  stdin?: string;
  env?: Record<string, string | null>;
};

/** Parsed $FAKE_LOG lines (empty when the file does not exist). */
export function readLog(logPath: string): FakeCall[] {
  let text: string;
  try {
    text = readFileSync(logPath, "utf8");
  } catch {
    return [];
  }
  return text
    .split("\n")
    .filter((l) => l !== "")
    .map((l) => JSON.parse(l) as FakeCall);
}
