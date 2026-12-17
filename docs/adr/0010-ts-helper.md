# ADR-10: How `@fastassert/mcp-test` lists a server and hands it to the binary

Status: accepted, 2026-11-10 (helpers#14). Numbered after the CLI's ADR-9 (surface hand-off), which this builds on.

## Context

The TypeScript helper must list a project's MCP server per role in memory, on SDK v1 (`@modelcontextprotocol/sdk` 1.x) and v2 (`@modelcontextprotocol/server` 2.x), and pass the raw list results to `fastassert surface --stdin` (stdin v1, ADR-9). It must work from vitest and Jest, with test files running in parallel workers, and never pass silently. The threat model and every call (C1–C16) are recorded on helpers#14.

## Decision

- **Own client (C1).** The helper ships a small JSON-RPC client and an in-memory transport pair instead of the SDK `Client`. Both SDKs share the server-side `Transport` shape, so one code path serves both. Pages stay as wire JSON (no zod reshaping), and `authInfo` is injected as the second `onmessage` argument (v1 reads `extra.authInfo`, v2 `ctx.http.authInfo`).
- **Run once in global setup (C3, user-approved).** vitest runs `setupFiles` once per test file, so clearing `.fastassert/` and writing the run marker happen in the runner's global setup. The vitest config is two lines (`globalSetup` + `setupFiles`); Jest stays one line (`preset`). The run ID and project root reach workers by `provide`/`inject` (vitest) or env (Jest), never by reading `run.json` back.
- **A cross-process lock (C5).** Each assertion holds `.fastassert/helper.lock` (a directory with the holder's pid) around its `surface` + `audit` pair, because `audit`'s local write path has no file lock.
- **A CJS build for Jest (C7).** The same sources build to `dist/cjs`; the Jest preset is a `.cjs` file because the package is ESM.

## Consequences

- One code path for SDK v1 and v2; the helper is testable with a fake binary and no SDK at runtime (zero runtime dependencies).
- The helper owns about 150 lines of JSON-RPC, and must track MCP list semantics (pagination, `-32601`) in step with the Go `mcpclient` (R8).
- The vitest config is two lines; the spec's one-line wording is fixed in cli#17.
- Revisit: SDK servers that drop `initialize` (stateless `server/discover` era); a CLI-side lock on `fastassert.lock`; Windows.
