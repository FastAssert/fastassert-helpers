module.exports = async (globalConfig, projectConfig) => {
  process.env.OWN_SETUP_RAN = "1";
  await require("@fastassert/mcp-test/jest/global").default(
    globalConfig,
    projectConfig,
  );
};
