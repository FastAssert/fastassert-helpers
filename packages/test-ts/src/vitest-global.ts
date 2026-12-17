import type { TestProject } from "vitest/node";
import { startRun } from "./run.js";

/**
 * vitest `globalSetup: ["@fastassert/mcp-test/vitest/global"]`: runs once per
 * run, clears `.fastassert/`, writes the run marker and hands the run ID and
 * project root to the workers (C3, C4).
 */
export default async function setup(project: TestProject): Promise<void> {
  const root = project.config.root;
  const runId = await startRun(root);
  project.provide("fastassertRunId", runId);
  project.provide("fastassertRoot", root);
}
