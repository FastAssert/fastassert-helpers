// SDK v1 (@modelcontextprotocol/sdk 1.x) fixture servers: low-level Server,
// setRequestHandler(<schema>, (request, extra) => ...), auth at extra.authInfo.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  ListPromptsRequestSchema,
  ListResourcesRequestSchema,
  ListResourceTemplatesRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { golden as readGolden, type GoldenName } from "../golden.js";

const methods = {
  tools: ListToolsRequestSchema,
  prompts: ListPromptsRequestSchema,
  resources: ListResourcesRequestSchema,
  resourceTemplates: ListResourceTemplatesRequestSchema,
} as const;
type Handler = (
  req: { params?: { cursor?: string } },
  extra: Record<string, unknown>,
) => Record<string, unknown>;
function on(s: Server, list: keyof typeof methods, h: Handler) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  s.setRequestHandler(methods[list] as any, h as any);
}

const INFO = { name: "demo", version: "1.2.3" };

/**
 * Serves a Go golden's pages verbatim, adding nextCursor "p2", "p3", ... between
 * pages. A declared sibling list the golden lacks gets one empty page.
 */
export function golden(name: GoldenName): Server {
  const pages = readGolden(name).pages;
  const has = (k: string) => pages[k] !== undefined;
  const capabilities: Record<string, object> = {};
  if (has("tools")) capabilities.tools = {};
  if (has("prompts")) capabilities.prompts = {};
  if (has("resources") || has("resourceTemplates")) capabilities.resources = {};
  const s = new Server(INFO, { capabilities });
  for (const list of Object.keys(methods) as (keyof typeof methods)[]) {
    const cap = list === "resourceTemplates" ? "resources" : list;
    if (!(cap in capabilities)) continue;
    const ps = pages[list] ?? [{ [list]: [] }];
    on(s, list, (req) => {
      const c = req.params?.cursor;
      const i = c === undefined ? 0 : Number(c.slice(1)) - 1;
      const page = { ...ps[i] };
      if (i < ps.length - 1) page.nextCursor = `p${i + 2}`;
      return page;
    });
  }
  return s;
}

/** Declares resources but handles only resources/list (no templates handler). */
export function noTemplates(): Server {
  const s = new Server(INFO, { capabilities: { resources: {} } });
  on(s, "resources", () => ({ resources: [] }));
  return s;
}

/** One page of `n` tools. */
export function manyTools(n: number): Server {
  const s = new Server(INFO, { capabilities: { tools: {} } });
  const tools = Array.from({ length: n }, (_, i) => ({
    name: `t${i}`,
    inputSchema: { type: "object" },
  }));
  on(s, "tools", () => ({ tools }));
  return s;
}

/**
 * Tenant-scoped tools (R2): one low-level Server whose tools/list filters on the
 * caller's auth scopes (extra.authInfo in SDK v1). "write" adds delete_file.
 */
export function tenant(): Server {
  const s = new Server(INFO, { capabilities: { tools: {} } });
  on(s, "tools", (_req, extra) => {
    const scopes =
      (extra.authInfo as { scopes?: string[] } | undefined)?.scopes ?? [];
    const tools = [{ name: "read_file", inputSchema: { type: "object" } }];
    if (scopes.includes("write"))
      tools.push({ name: "delete_file", inputSchema: { type: "object" } });
    return { tools };
  });
  return s;
}

function registerTools(s: McpServer, names: string[]): McpServer {
  for (const name of names) {
    s.registerTool(name, { description: name }, async () => ({ content: [] }));
  }
  return s;
}

/** R2 factory fixture: a new McpServer per role; only admin registers delete_file. */
export function createServer(role: string): McpServer {
  const names = role === "admin" ? ["read_file", "delete_file"] : ["read_file"];
  return registerTools(new McpServer(INFO), names);
}

/** R2 singleton fixture: one McpServer built once, registration fixed at construction. */
const shared = registerTools(new McpServer(INFO), ["read_file"]);
export function singleton(): McpServer {
  return shared;
}
