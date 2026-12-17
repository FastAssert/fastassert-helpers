const { surface } = require("@fastassert/mcp-test");
const { createServer } = require("./server.cjs");

test.each(["viewer", "admin"])("%s matches the lockfile", async (role) => {
  expect(process.env.OWN_SETUP_RAN).toBe("1");
  await expect(surface((r) => createServer(r), { role })).toMatchLockfile();
});
