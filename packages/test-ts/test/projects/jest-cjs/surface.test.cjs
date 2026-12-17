const { surface } = require("@fastassert/mcp-test");
const { createServer } = require("./server.cjs");

test.each(["viewer", "admin"])("%s matches the lockfile", async (role) => {
  await expect(surface((r) => createServer(r), { role })).toMatchLockfile();
});
