import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Fixture projects are run by spawning their own runner (src/projects.test.ts).
    exclude: ["**/node_modules/**", "dist/**", "test/projects/**"],
  },
});
