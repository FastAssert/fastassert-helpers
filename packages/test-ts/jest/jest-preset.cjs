// Jest preset: `preset: "@fastassert/mcp-test/jest"`. Absolute paths, because
// preset-relative paths would resolve against the user's rootDir.
module.exports = {
  globalSetup: require.resolve("../dist/cjs/jest-global.js"),
  setupFilesAfterEnv: [require.resolve("../dist/cjs/jest-setup.js")],
};
