import { expect, it } from "vitest";
import { surface } from "@fastassert/mcp-test";
import { createServer } from "./server.js";

it.each(["ops"])("%s matches the lockfile", async (role) => {
  await expect(surface((r) => createServer(r), { role })).toMatchLockfile();
});
