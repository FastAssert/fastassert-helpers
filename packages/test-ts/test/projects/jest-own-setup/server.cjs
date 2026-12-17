const { McpServer } = require("@modelcontextprotocol/sdk/server/mcp.js");

exports.createServer = function createServer(role) {
  const s = new McpServer({ name: "fixture", version: "1.0.0" });
  s.registerTool("read_file", { description: "read" }, async () => ({
    content: [],
  }));
  if (role === "admin") {
    s.registerTool("delete_file", { description: "delete" }, async () => ({
      content: [],
    }));
  }
  return s;
};
