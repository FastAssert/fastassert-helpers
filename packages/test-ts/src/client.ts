import { escapeForMessage } from "./text.js";
import { memoryPair, RpcError } from "./transport.js";

export type Pages = {
  tools: Record<string, unknown>[];
  prompts: Record<string, unknown>[];
  resources: Record<string, unknown>[];
  resourceTemplates: Record<string, unknown>[];
};
export type ServerInfo = {
  name: string;
  version: string;
  protocolVersion: string;
};
export interface ServerLike {
  connect(transport: unknown): Promise<void>;
  close(): Promise<void>;
}

// Same identity and limits as the Go client (internal/mcpclient), so the helper
// and `dump` see the same surface (R8, R25).
const PROTOCOL_VERSION = "2025-11-25";
const CLIENT_INFO = { name: "mcp-client", version: "1.0.0" };
const MAX_PAGES = 500;
const MAX_CURSOR_BYTES = 65536;
const MSG_MAX = 512;

const LISTS = [
  ["tools", "tools/list", "tools"],
  ["prompts", "prompts/list", "prompts"],
  ["resources", "resources/list", "resources"],
  ["resourceTemplates", "resources/templates/list", "resources"],
] as const;

const isNonEmpty = (v: unknown): v is string =>
  typeof v === "string" && v !== "";

function failed(method: string, e: unknown): Error {
  if (e instanceof RpcError) {
    return new Error(
      `${method} failed (${e.code}): ${escapeForMessage(e.message, MSG_MAX)}`,
    );
  }
  return new Error(escapeForMessage((e as Error).message, MSG_MAX));
}

/**
 * Connects `server` in memory, runs the initialize handshake and reads all
 * four lists with pagination. The pages are the server's list results as wire
 * JSON. `server.close()` is always called before this returns or throws.
 */
export async function listSurface(
  server: ServerLike,
  opts: { authInfo?: object; startupMs?: number; requestMs?: number },
): Promise<{ server?: ServerInfo; pages: Pages }> {
  const startupMs = opts.startupMs ?? 15_000;
  const requestMs = opts.requestMs ?? 10_000;
  const { serverSide, client } = memoryPair(opts.authInfo);
  try {
    await server.connect(serverSide);
    let init: Record<string, unknown>;
    try {
      init = await client.request(
        "initialize",
        {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: CLIENT_INFO,
        },
        startupMs,
      );
    } catch (e) {
      throw failed("initialize", e);
    }
    await client.notify("notifications/initialized");

    const caps = (init.capabilities ?? {}) as Record<string, unknown>;
    const info = (init.serverInfo ?? {}) as Record<string, unknown>;
    const serverInfo =
      isNonEmpty(info.name) && isNonEmpty(info.version)
        ? {
            name: info.name,
            version: info.version,
            protocolVersion:
              typeof init.protocolVersion === "string"
                ? init.protocolVersion
                : "",
          }
        : undefined;

    const pages: Pages = {
      tools: [],
      prompts: [],
      resources: [],
      resourceTemplates: [],
    };
    for (const [key, method, cap] of LISTS) {
      const declared = caps[cap] !== undefined && caps[cap] !== null;
      const seen = new Set<string>();
      let cursor: string | undefined;
      for (;;) {
        let page: Record<string, unknown>;
        try {
          page = await client.request(
            method,
            cursor === undefined ? {} : { cursor },
            requestMs,
          );
        } catch (e) {
          if (
            e instanceof RpcError &&
            e.code === -32601 &&
            pages[key].length === 0
          ) {
            if (!declared) break; // the list is not supported
            if (key === "resourceTemplates") {
              throw new Error(
                "resources is declared but resources/templates/list is not handled; add a handler returning {resourceTemplates: []}",
                {
                  // eslint-disable-next-line preserve-caught-error -- the caught error holds raw server text; an escaped copy is the cause
                  cause: new RpcError(
                    e.code,
                    escapeForMessage(e.message, MSG_MAX),
                  ),
                },
              );
            }
          }
          throw failed(method, e);
        }
        pages[key].push(page);
        const next = page.nextCursor;
        if (next === undefined || next === null) break;
        if (typeof next !== "string")
          throw new Error(`${method} nextCursor must be a string or null`);
        if (pages[key].length >= MAX_PAGES) break;
        if (seen.has(next)) break;
        if (Buffer.byteLength(next, "utf8") > MAX_CURSOR_BYTES) break;
        seen.add(next);
        cursor = next;
      }
    }
    return serverInfo === undefined ? { pages } : { server: serverInfo, pages };
  } finally {
    client.close();
    await server.close().catch(() => {});
  }
}
