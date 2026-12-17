import { HelperError } from "./binary.js";
import {
  listSurface,
  type Pages,
  type ServerInfo,
  type ServerLike,
} from "./client.js";
import { ID_RE } from "./run.js";
import { escapeForMessage } from "./text.js";

/** The package version; a test keeps it equal to package.json. */
export const VERSION = "0.0.0";

/** Builds a fresh server for one role and view (R2). `view` is "default" until helpers#15. */
export type Factory = (
  role: string,
  view: string,
) => ServerLike | Promise<ServerLike>;

export type SurfaceOptions = {
  /** Defaults to "default". Same pattern as Go's surface.ValidID. */
  role?: string;
  /** Passed to the server with every request, as the transport's `authInfo` (R2). */
  authInfo?: object;
};

export type CapturedSurface = {
  readonly kind: "fastassert.captured";
  role: string;
  view: "default";
  server?: ServerInfo;
  pages: Pages;
};

const isServer = (s: unknown): s is ServerLike =>
  typeof s === "object" &&
  s !== null &&
  typeof (s as ServerLike).connect === "function" &&
  typeof (s as ServerLike).close === "function";

/**
 * Lists the server the factory builds for `role`, in memory. Pure: it never
 * spawns the binary; `toMatchLockfile()` does that with the result (C6).
 */
export async function surface(
  factory: Factory,
  options: SurfaceOptions = {},
): Promise<CapturedSurface> {
  const role = options.role ?? "default";
  if (!ID_RE.test(role)) {
    throw new HelperError(
      `role ${JSON.stringify(escapeForMessage(role, 80))} must match ${ID_RE.source}`,
    );
  }
  const view = "default" as const;
  let server: unknown;
  try {
    server = await factory(role, view);
  } catch (e) {
    throw new HelperError(
      `factory for role "${role}" threw: ${escapeForMessage(String((e as Error)?.message ?? e), 512)}`,
      {
        cause: e,
      },
    );
  }
  if (!isServer(server)) {
    throw new HelperError(
      `factory for role "${role}" did not return an MCP server (needs connect())`,
    );
  }
  const listed = await listSurface(
    server,
    options.authInfo === undefined ? {} : { authInfo: options.authInfo },
  );
  const captured: CapturedSurface = {
    kind: "fastassert.captured",
    role,
    view,
    pages: listed.pages,
  };
  if (listed.server !== undefined) captured.server = listed.server;
  return captured;
}

/** The stdin v1 envelope (ADR-9), keys in this exact order. */
export function buildEnvelope(
  c: CapturedSurface,
  runId: string,
  producer: { name: string; version: string },
): string {
  const env: Record<string, unknown> = { stdinVersion: 1, producer, runId };
  if (c.server !== undefined) env.server = c.server;
  env.pages = c.pages;
  return JSON.stringify(env);
}
