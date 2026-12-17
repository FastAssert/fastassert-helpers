import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildEnvelope,
  surface,
  VERSION,
  type CapturedSurface,
} from "./surface.js";
import { golden as readGolden, pagesMatchGolden } from "../test/golden.js";
import * as v1 from "../test/servers/v1.js";
import * as v2 from "../test/servers/v2.js";

const toolNames = (c: CapturedSurface) =>
  c.pages.tools.flatMap((p) =>
    (p.tools as { name: string }[]).map((t) => t.name),
  );

describe.each([
  ["v1", v1],
  ["v2", v2],
] as const)("SDK %s", (_n, S) => {
  it("tenant-scoped fixture: authInfo per role gives that role's tools", async () => {
    const viewer = await surface(() => S.tenant(), {
      role: "viewer",
      authInfo: { scopes: ["read"] },
    });
    const admin = await surface(() => S.tenant(), {
      role: "admin",
      authInfo: { scopes: ["read", "write"] },
    });
    expect(toolNames(viewer)).toEqual(["read_file"]);
    expect(toolNames(admin)).toEqual(["read_file", "delete_file"]);
    expect(viewer.role).toBe("viewer");
    expect(admin.view).toBe("default");
  });

  it("buildEnvelope on the full golden capture matches full.stdin.json", async () => {
    const c = await surface(() => S.golden("full"), { role: "viewer" });
    const raw = buildEnvelope(c, "run-1", {
      name: "@fastassert/mcp-test",
      version: "0.1.0",
    });
    const env = JSON.parse(raw) as Record<string, unknown>;
    const want = readGolden("full");
    expect(Object.keys(env)).toEqual([
      "stdinVersion",
      "producer",
      "runId",
      "server",
      "pages",
    ]);
    expect(
      raw.startsWith(
        '{"stdinVersion":1,"producer":{"name":"@fastassert/mcp-test","version":"0.1.0"},"runId":"run-1","server":{',
      ),
    ).toBe(true);
    const server = env.server as Record<string, unknown>;
    expect({ ...server, protocolVersion: "x" }).toEqual({
      ...want.server,
      protocolVersion: "x",
    });
    expect(env.stdinVersion).toBe(want.stdinVersion);
    expect(
      pagesMatchGolden(
        env.pages as Record<string, Record<string, unknown>[]>,
        want,
      ),
    ).toEqual([]);
  });
});

describe("surface (factory API, R2)", () => {
  it("a factory builds a server per role: different lists", async () => {
    const viewer = await surface((r) => v1.createServer(r), { role: "viewer" });
    const admin = await surface((r) => v1.createServer(r), { role: "admin" });
    expect(toolNames(viewer)).toEqual(["read_file"]);
    expect(toolNames(admin)).toEqual(["read_file", "delete_file"]);
  });

  it("a singleton built once gives identical lists for every role", async () => {
    const viewer = await surface(() => v1.singleton(), { role: "viewer" });
    const admin = await surface(() => v1.singleton(), { role: "admin" });
    expect(toolNames(admin)).toEqual(toolNames(viewer));
  });

  it("calls the factory once with (role, 'default') and closes the server once", async () => {
    const calls: unknown[][] = [];
    let closed = 0;
    await surface(
      (role, view) => {
        calls.push([role, view]);
        const s = v2.golden("empty");
        const close = s.close.bind(s);
        s.close = async () => {
          closed++;
          await close();
        };
        return s;
      },
      { role: "viewer" },
    );
    expect(calls).toEqual([["viewer", "default"]]);
    expect(closed).toBe(1);
  });

  it("role defaults to 'default'", async () => {
    const c = await surface(() => v2.golden("empty"));
    expect(c.role).toBe("default");
  });

  it.each(["a b", "", "r".repeat(65), "../x", "a\nb"])(
    "role %j is rejected before the factory runs",
    async (role) => {
      let called = false;
      await expect(
        surface(
          () => {
            called = true;
            return v2.golden("empty");
          },
          { role },
        ),
      ).rejects.toThrow("role");
      expect(called).toBe(false);
    },
  );

  it('a leading "-" is a valid role, as in Go (C8 passes it as --role=-x)', async () => {
    const c = await surface(() => v2.golden("empty"), { role: "-x" });
    expect(c.role).toBe("-x");
  });

  it("a factory that returns a non-server fails clearly", async () => {
    await expect(
      surface(() => ({}) as never, { role: "viewer" }),
    ).rejects.toThrow(
      'factory for role "viewer" did not return an MCP server (needs connect())',
    );
  });

  it("a factory that throws is wrapped with the role named", async () => {
    await expect(
      surface(
        () => {
          throw new Error("boom");
        },
        { role: "admin" },
      ),
    ).rejects.toThrow('factory for role "admin" threw: boom');
  });

  it("a factory whose promise rejects is wrapped too", async () => {
    await expect(
      surface(() => Promise.reject(new Error("later")), { role: "admin" }),
    ).rejects.toThrow('factory for role "admin" threw: later');
  });

  it("VERSION equals package.json version", () => {
    const pkg = JSON.parse(
      readFileSync(new URL("../package.json", import.meta.url), "utf8"),
    ) as { version: string };
    expect(VERSION).toBe(pkg.version);
  });
});
