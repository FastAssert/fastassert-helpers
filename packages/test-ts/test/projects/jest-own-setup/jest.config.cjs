module.exports = {
  preset: "@fastassert/mcp-test/jest",
  // A project's own globalSetup replaces the preset's, so it calls ours.
  globalSetup: "<rootDir>/setup.cjs",
  testMatch: ["**/*.test.cjs"],
};
