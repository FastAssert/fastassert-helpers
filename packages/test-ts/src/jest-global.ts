import { startRun } from "./run.js";

/**
 * Jest `globalSetup` (set by the preset): runs once per run in the main
 * process; the workers inherit the env set here (C3, C4).
 */
export default async function globalSetup(globalConfig: {
  rootDir: string;
}): Promise<void> {
  const root = globalConfig.rootDir;
  process.env.FASTASSERT_RUN_ID = await startRun(root);
  process.env.FASTASSERT_ROOT = root;
}
