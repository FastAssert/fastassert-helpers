import { defineConfig } from "vitest/config";

// setupFiles without globalSetup: the helper must refuse to run.
export default defineConfig({
  test: { setupFiles: ["@fastassert/mcp-test/vitest"] },
});
