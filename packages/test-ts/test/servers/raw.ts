// A hand-written server for client edge cases: it speaks JSON-RPC straight to
// the transport, so a test controls every byte the client sees.
export type Msg = Record<string, unknown>;
type Transport = {
  start(): Promise<void>;
  send(m: Msg): Promise<void>;
  close(): Promise<void>;
  onmessage?: (m: Msg, extra?: { authInfo?: unknown }) => void;
};
export type Ctx = {
  reply(r: Msg): void;
  send(m: Msg): void;
  extra?: { authInfo?: unknown };
};

export function initResult(
  capabilities: Msg,
  serverInfo: Msg = { name: "demo", version: "1.2.3" },
): Msg {
  return {
    result: { protocolVersion: "2025-11-25", capabilities, serverInfo },
  };
}

export function rawServer(onMessage: (m: Msg, ctx: Ctx) => void) {
  let t: Transport | undefined;
  const server = {
    closed: 0,
    async connect(transport: unknown) {
      t = transport as Transport;
      t.onmessage = (m, extra) =>
        onMessage(m, {
          reply: (r) => void t?.send({ jsonrpc: "2.0", id: m.id, ...r }),
          send: (x) => void t?.send(x),
          extra,
        });
      await t.start();
    },
    async close() {
      server.closed++;
      await t?.close();
    },
  };
  return server;
}

/** A server that answers initialize with `caps` and every list via `list`. */
export function listServer(
  caps: Msg,
  list: (method: string, params: Msg, ctx: Ctx) => void,
  serverInfo?: Msg,
) {
  return rawServer((m, ctx) => {
    if (m.method === "initialize")
      return ctx.reply(initResult(caps, serverInfo));
    if (typeof m.method === "string" && m.method.endsWith("/list")) {
      return list(m.method, (m.params ?? {}) as Msg, ctx);
    }
  });
}
