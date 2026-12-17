import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { currentRun, ID_RE, startRun } from "./run.js";
import { tempDir } from "../test/fake.js";

describe("currentRun", () => {
  // currentRun never reads the disk, so this also covers a stale
  // .fastassert/run.json left by an earlier run (Review focus 3).
  it("without global setup, fails with the config lines to add", () => {
    expect(() => currentRun({})).toThrow(
      'globalSetup: ["@fastassert/mcp-test/vitest/global"]',
    );
    expect(() => currentRun({})).toThrow(
      'setupFiles: ["@fastassert/mcp-test/vitest"]',
    );
    expect(() => currentRun({})).toThrow('preset: "@fastassert/mcp-test/jest"');
    expect(() => currentRun({})).toThrow("@fastassert/mcp-test/jest/global");
  });

  it("returns the run ID and root from the environment", () => {
    expect(
      currentRun({ FASTASSERT_RUN_ID: "abc-1_2", FASTASSERT_ROOT: "/proj" }),
    ).toEqual({
      runId: "abc-1_2",
      root: "/proj",
    });
  });

  it.each(["../x", "a b", "", "r".repeat(65)])("rejects run ID %j", (id) => {
    expect(() =>
      currentRun({ FASTASSERT_RUN_ID: id, FASTASSERT_ROOT: "/proj" }),
    ).toThrow();
  });

  it("rejects a relative or missing root", () => {
    expect(() =>
      currentRun({ FASTASSERT_RUN_ID: "a", FASTASSERT_ROOT: "proj" }),
    ).toThrow();
    expect(() => currentRun({ FASTASSERT_RUN_ID: "a" })).toThrow();
  });

  it("ID_RE is Go's ValidID pattern", () => {
    expect(ID_RE.source).toBe("^[A-Za-z0-9_-]{1,64}$");
  });
});

describe("startRun", () => {
  it("clears .fastassert/ and writes the run marker", async () => {
    const root = tempDir();
    mkdirSync(join(root, ".fastassert", "surface"), { recursive: true });
    writeFileSync(join(root, ".fastassert", "surface", "x.json"), "{}");
    mkdirSync(join(root, ".fastassert", "helper.lock"));
    const id = await startRun(root, () => "run-7");
    expect(id).toBe("run-7");
    expect(readdirSync(join(root, ".fastassert"))).toEqual(["run.json"]);
    expect(readFileSync(join(root, ".fastassert", "run.json"), "utf8")).toBe(
      '{"runId":"run-7"}\n',
    );
  });

  it("creates .fastassert/ when missing; the default ID is a valid run ID", async () => {
    const root = tempDir();
    const id = await startRun(root);
    expect(ID_RE.test(id)).toBe(true);
    expect(existsSync(join(root, ".fastassert", "run.json"))).toBe(true);
  });

  it("refuses a symlinked .fastassert and leaves the target untouched", async () => {
    const root = tempDir();
    const target = tempDir();
    writeFileSync(join(target, "keep.txt"), "x");
    symlinkSync(target, join(root, ".fastassert"));
    await expect(startRun(root)).rejects.toThrow(".fastassert");
    expect(readdirSync(target)).toEqual(["keep.txt"]);
  });

  it("refuses .fastassert as a regular file", async () => {
    const root = tempDir();
    writeFileSync(join(root, ".fastassert"), "x");
    await expect(startRun(root)).rejects.toThrow(".fastassert");
    expect(readFileSync(join(root, ".fastassert"), "utf8")).toBe("x");
  });
});
