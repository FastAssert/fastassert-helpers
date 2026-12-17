/**
 * An in-memory transport pair. The server side is an MCP SDK `Transport`
 * (the shape SDK v1 and v2 share); the client side is a minimal JSON-RPC
 * requester. Every message is deep-copied through JSON in both directions, so
 * the helper sees exactly what a wire client would (C1), and `authInfo` is
 * handed to the server as the second `onmessage` argument (R2).
 */

type Msg = Record<string, unknown>;

/** A JSON-RPC error answer from the server (or one the transport made up). */
export class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

export interface ServerTransport {
  start(): Promise<void>;
  send(message: Msg): Promise<void>;
  close(): Promise<void>;
  onmessage?: (message: Msg, extra?: { authInfo?: unknown }) => void;
  onclose?: () => void;
  onerror?: (error: Error) => void;
}

export interface ClientEnd {
  request(
    method: string,
    params: Msg | undefined,
    timeoutMs: number,
  ): Promise<Msg>;
  notify(method: string): Promise<void>;
  close(): void;
}

/** Thrown when a request is not answered in time. */
export class TimeoutError extends Error {}

const NOT_JSON = -32603;
const MAX_SERVER_REQUESTS = 64;

export function memoryPair(authInfo?: object): {
  serverSide: ServerTransport;
  client: ClientEnd;
} {
  type Pending = {
    method: string;
    resolve: (m: Msg) => void;
    reject: (e: Error) => void;
    timer: NodeJS.Timeout;
  };
  const pending = new Map<number, Pending>();
  let nextId = 1;
  let closed = false;
  let served = 0; // server-to-client requests answered (Go: maxServerRequests)
  const extra = authInfo === undefined ? undefined : { authInfo };

  const failAll = (e: Error) => {
    for (const [id, p] of pending) {
      clearTimeout(p.timer);
      pending.delete(id);
      p.reject(e);
    }
  };

  const toServer = (m: Msg) => {
    const copy = JSON.parse(JSON.stringify(m)) as Msg;
    queueMicrotask(() => serverSide.onmessage?.(copy, extra));
  };

  // A message from the server, already a JSON copy.
  const fromServer = (m: Msg) => {
    const id = m.id;
    if (typeof m.method === "string") {
      // A server-to-client request: ping gets {}, anything else -32601.
      // The helper never samples, elicits or lists roots (spec, G10).
      if (id === undefined || id === null) return; // a notification
      if (++served > MAX_SERVER_REQUESTS) {
        closed = true;
        failAll(
          new Error(
            `the server sent more than ${MAX_SERVER_REQUESTS} requests`,
          ),
        );
        return;
      }
      toServer(
        m.method === "ping"
          ? { jsonrpc: "2.0", id, result: {} }
          : {
              jsonrpc: "2.0",
              id,
              error: { code: -32601, message: "Method not found" },
            },
      );
      return;
    }
    if (typeof id !== "number") return;
    const p = pending.get(id);
    if (!p) return;
    clearTimeout(p.timer);
    pending.delete(id);
    const error = m.error as { code?: unknown; message?: unknown } | undefined;
    if (error !== undefined) {
      p.reject(
        new RpcError(
          typeof error.code === "number" ? error.code : 0,
          typeof error.message === "string" ? error.message : "",
        ),
      );
    } else {
      p.resolve((m.result ?? {}) as Msg);
    }
  };

  const serverSide: ServerTransport = {
    async start() {},
    async send(message) {
      if (closed) return;
      let copy: Msg;
      try {
        copy = JSON.parse(JSON.stringify(message)) as Msg;
      } catch (e) {
        // C15: an answer that cannot be serialised becomes an error for its
        // request at once, instead of a silent timeout.
        const id = message.id;
        const p = typeof id === "number" ? pending.get(id) : undefined;
        if (p) {
          fromServer({
            jsonrpc: "2.0",
            id,
            error: {
              code: NOT_JSON,
              message: `the server's ${p.method} result is not JSON: ${(e as Error).message}`,
            },
          });
          return;
        }
        throw e;
      }
      queueMicrotask(() => fromServer(copy));
    },
    async close() {
      if (closed) return;
      closed = true;
      failAll(new Error("the server closed the connection"));
      serverSide.onclose?.();
    },
  };

  const client: ClientEnd = {
    request(method, params, timeoutMs) {
      if (closed)
        return Promise.reject(new Error("the server closed the connection"));
      const id = nextId++;
      return new Promise<Msg>((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(
            new TimeoutError(
              `the server did not answer ${method} within ${timeoutMs} ms`,
            ),
          );
        }, timeoutMs);
        pending.set(id, { method, resolve, reject, timer });
        toServer(
          params === undefined
            ? { jsonrpc: "2.0", id, method }
            : { jsonrpc: "2.0", id, method, params },
        );
      });
    },
    async notify(method) {
      if (!closed) toServer({ jsonrpc: "2.0", method });
    },
    close() {
      failAll(new Error("the client closed the connection"));
    },
  };

  return { serverSide, client };
}
