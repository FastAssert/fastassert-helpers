import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globalSetup: ["@fastassert/mcp-test/vitest/global"],
    setupFiles: ["@fastassert/mcp-test/vitest"],
  },
});
