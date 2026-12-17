import { describe, expect, it } from "vitest";
import { listSurface } from "./client.js";
import { golden as readGolden, pagesMatchGolden } from "../test/golden.js";
import {
  initResult,
  listServer,
  rawServer,
  type Msg,
} from "../test/servers/raw.js";
import * as v1 from "../test/servers/v1.js";
import * as v2 from "../test/servers/v2.js";

const ESC = String.fromCharCode(0x1b);
const err = (code: number, message: string): Msg => ({
  error: { code, message },
});

describe.each([
  ["v1", v1],
  ["v2", v2],
] as const)("SDK %s", (_name, S) => {
  it("full golden: page 1 carries nextCursor p2 and page 2 is read", async () => {
    const { pages } = await listSurface(S.golden("full"), {});
    expect(pages.tools).toHaveLength(2);
    expect(pages.tools[0]).toMatchObject({ nextCursor: "p2" });
    expect(pagesMatchGolden(pages, readGolden("full"))).toEqual([]);
  });

  it.each(["templates", "empty"] as const)(
    "%s golden matches per list (C12)",
    async (name) => {
      const { pages } = await listSurface(S.golden(name), {});
      expect(pagesMatchGolden(pages, readGolden(name))).toEqual([]);
    },
  );

  it("empty: a server with no capabilities gives four empty lists", async () => {
    const { pages } = await listSurface(S.golden("empty"), {});
    expect(pages).toEqual({
      tools: [],
      prompts: [],
      resources: [],
      resourceTemplates: [],
    });
  });

  it("server info comes from initialize", async () => {
    const { server } = await listSurface(S.golden("full"), {});
    expect(server).toMatchObject({ name: "demo", version: "1.2.3" });
    expect(typeof server?.protocolVersion).toBe("string");
  });

  it("declared resources without a templates handler fails with what to add", async () => {
    await expect(listSurface(S.noTemplates(), {})).rejects.toThrow(
      "resources is declared but resources/templates/list is not handled; add a handler returning {resourceTemplates: []}",
    );
  });

  it("5,000 tools list within 2 s", async () => {
    const t0 = Date.now();
    const { pages } = await listSurface(S.manyTools(5000), {});
    expect((pages.tools[0]?.tools as unknown[]).length).toBe(5000);
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});

describe("listSurface (hand-written servers)", () => {
  it("sends initialize with the Go client's identity, then initialized", async () => {
    const seen: Msg[] = [];
    const s = rawServer((m, ctx) => {
      seen.push(m);
      if (m.method === "initialize") ctx.reply(initResult({}));
      else if (m.id !== undefined) ctx.reply(err(-32601, "nope"));
    });
    await listSurface(s, {});
    expect(seen[0]?.params).toEqual({
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "mcp-client", version: "1.0.0" },
    });
    expect(seen[1]?.method).toBe("notifications/initialized");
  });

  it("passes authInfo as the second onmessage argument", async () => {
    let auth: unknown;
    const s = listServer({ tools: {} }, (_m, _p, ctx) => {
      auth = ctx.extra?.authInfo;
      ctx.reply({ result: { tools: [] } });
    });
    await listSurface(s, { authInfo: { scopes: ["read"] } });
    expect(auth).toEqual({ scopes: ["read"] });
  });

  it("omits server when serverInfo.version is empty", async () => {
    const s = listServer({}, (_m, _p, ctx) => ctx.reply(err(-32601, "x")), {
      name: "demo",
      version: "",
    });
    const r = await listSurface(s, {});
    expect(r.server).toBeUndefined();
  });

  it("follows an empty-string cursor", async () => {
    const cursors: unknown[] = [];
    const s = listServer({ tools: {} }, (m, p, ctx) => {
      if (m !== "tools/list") return ctx.reply(err(-32601, "x"));
      cursors.push(p.cursor);
      ctx.reply({
        result:
          cursors.length === 1 ? { tools: [], nextCursor: "" } : { tools: [] },
      });
    });
    const { pages } = await listSurface(s, {});
    expect(pages.tools).toHaveLength(2);
    expect(cursors).toEqual([undefined, ""]);
  });

  it("stops at a repeated cursor, keeping every page read", async () => {
    const next = ["a", "b", "a", "c"];
    let i = 0;
    const s = listServer({ tools: {} }, (m, _p, ctx) => {
      if (m !== "tools/list") return ctx.reply(err(-32601, "x"));
      ctx.reply({ result: { tools: [], nextCursor: next[i++] } });
    });
    const { pages } = await listSurface(s, {});
    expect(pages.tools).toHaveLength(3);
  });

  it("stops at 500 pages", async () => {
    let i = 0;
    const s = listServer({ tools: {} }, (m, _p, ctx) => {
      if (m !== "tools/list") return ctx.reply(err(-32601, "x"));
      ctx.reply({ result: { tools: [], nextCursor: `c${i++}` } });
    });
    const { pages } = await listSurface(s, {});
    expect(pages.tools).toHaveLength(500);
  });

  it("keeps but does not follow a cursor over 64 KiB (bytes)", async () => {
    let calls = 0;
    const big = String.fromCharCode(0xe9).repeat(33 * 1024); // 66 KiB in UTF-8, 33 K characters
    const s = listServer({ tools: {} }, (m, _p, ctx) => {
      if (m !== "tools/list") return ctx.reply(err(-32601, "x"));
      calls++;
      ctx.reply({ result: { tools: [], nextCursor: big } });
    });
    const { pages } = await listSurface(s, {});
    expect(pages.tools).toHaveLength(1);
    expect(calls).toBe(1);
  });

  it("rejects a non-string nextCursor", async () => {
    const s = listServer({ tools: {} }, (m, _p, ctx) =>
      ctx.reply(
        m === "tools/list"
          ? { result: { tools: [], nextCursor: 5 } }
          : err(-32601, "x"),
      ),
    );
    await expect(listSurface(s, {})).rejects.toThrow(
      "tools/list nextCursor must be a string or null",
    );
  });

  it("-32601 from an undeclared list is 'not supported'; from a declared one it fails", async () => {
    const undeclared = listServer({ tools: {} }, (m, _p, ctx) =>
      ctx.reply(
        m === "tools/list"
          ? { result: { tools: [] } }
          : err(-32601, "Method not found"),
      ),
    );
    const { pages } = await listSurface(undeclared, {});
    expect(pages.prompts).toEqual([]);
    const declared = listServer({ tools: {} }, (_m, _p, ctx) =>
      ctx.reply(err(-32601, "Method not found")),
    );
    await expect(listSurface(declared, {})).rejects.toThrow("tools/list");
  });

  it("answers server-to-client requests: ping with {}, sampling with -32601", async () => {
    const answers: Msg[] = [];
    const s = rawServer((m, ctx) => {
      if (m.method === "initialize")
        return ctx.reply(initResult({ tools: {} }));
      if (m.id === 900 || m.id === 901) return void answers.push(m);
      if (m.method === "tools/list") {
        ctx.send({ jsonrpc: "2.0", id: 900, method: "ping" });
        ctx.send({
          jsonrpc: "2.0",
          id: 901,
          method: "sampling/createMessage",
          params: {},
        });
        return ctx.reply({ result: { tools: [] } });
      }
      if (m.id !== undefined) ctx.reply(err(-32601, "x"));
    });
    await listSurface(s, {});
    expect(answers.find((a) => a.id === 900)).toMatchObject({ result: {} });
    expect(answers.find((a) => a.id === 901)).toMatchObject({
      error: { code: -32601 },
    });
  });

  it("a server that never answers initialize times out and is closed", async () => {
    const s = rawServer(() => {});
    await expect(listSurface(s, { startupMs: 50 })).rejects.toThrow(
      "did not answer initialize within",
    );
    expect(s.closed).toBe(1);
  });

  it("a list request that never answers times out naming the list", async () => {
    const s = listServer({ tools: {}, prompts: {} }, (m, _p, ctx) => {
      if (m === "prompts/list") return;
      ctx.reply(
        m === "tools/list" ? { result: { tools: [] } } : err(-32601, "x"),
      );
    });
    await expect(listSurface(s, { requestMs: 50 })).rejects.toThrow(
      "prompts/list",
    );
    expect(s.closed).toBe(1);
  });

  it.each([
    ["BigInt", () => ({ tools: [{ n: BigInt(1) }] })],
    [
      "a cycle",
      () => {
        const o: Record<string, unknown> = { tools: [] };
        o.self = o;
        return o;
      },
    ],
  ])("a result with %s fails at once (C15)", async (_n, make) => {
    const s = listServer({ tools: {} }, (m, _p, ctx) =>
      ctx.reply(m === "tools/list" ? { result: make() } : err(-32601, "x")),
    );
    const t0 = Date.now();
    await expect(listSurface(s, {})).rejects.toThrow(
      "the server's tools/list result is not JSON",
    );
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it("escapes control characters in a server's error message", async () => {
    const s = listServer({ tools: {} }, (_m, _p, ctx) =>
      ctx.reply(err(-32000, ESC + "]8;;evil" + String.fromCharCode(7))),
    );
    const e = (await listSurface(s, {}).catch((x: unknown) => x)) as Error;
    expect(e.message).not.toContain(ESC);
    expect(e.message).toContain("\\u001b");
  });
});

describe("listSurface (review fixes)", () => {
  it("the cause of the templates error is escaped too", async () => {
    const ESC2 = String.fromCharCode(0x1b);
    const s = listServer({ resources: {} }, (m, _p, ctx) =>
      ctx.reply(
        m === "resources/list"
          ? { result: { resources: [] } }
          : err(-32601, ESC2 + "]8;;x"),
      ),
    );
    const e = (await listSurface(s, {}).catch((x: unknown) => x)) as Error & {
      cause?: Error;
    };
    expect(e.message).toContain("resources/templates/list is not handled");
    expect(String(e.cause?.message ?? "")).not.toContain(ESC2);
  });

  it("more than 64 server-to-client requests end the session (Go parity)", async () => {
    const s = rawServer((m, ctx) => {
      if (m.method === "initialize")
        return ctx.reply(initResult({ tools: {} }));
      if (m.method === "tools/list") {
        for (let i = 0; i < 100; i++)
          ctx.send({ jsonrpc: "2.0", id: 1000 + i, method: "ping" });
        return;
      }
      if (m.id !== undefined && m.method !== undefined)
        ctx.reply(err(-32601, "x"));
    });
    await expect(listSurface(s, { requestMs: 5000 })).rejects.toThrow(
      "the server sent more than 64 requests",
    );
  });
});
