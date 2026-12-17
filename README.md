# fastassert-helpers

Test-suite helpers that snapshot an MCP server's tool surface for FastAssert.

Two thin packages, one repo, one release flow:

- `packages/test-ts`: `@fastassert/mcp-test`, the vitest/jest helper (v0.1). Usage: [`packages/test-ts/README.md`](packages/test-ts/README.md).
- `packages/test-py`: `pytest-fastassert`, the pytest plugin (v0.1.x).

**Status: v0.1.** `@fastassert/mcp-test` is published to npm with provenance; `pytest-fastassert` follows in v0.1.x.

The CLI, its rules and its docs are in [FastAssert/fastassert-cli](https://github.com/FastAssert/fastassert-cli).

## Development

No git hooks: CI is the gate, and runs the same commands.

- TypeScript (Node 22 or 24): `cd packages/test-ts && npm ci && npm run check` (format, lint, typecheck, build, tests). The real-binary golden test runs only locally: build the CLI (`go build -o $TMPDIR/fastassert ./cmd/fastassert` in `fastassert-cli`), then `FASTASSERT_E2E_BIN=$TMPDIR/fastassert npm test -- golden`.
- Python (3.11 to 3.13, with [uv](https://docs.astral.sh/uv/)): `cd packages/test-py && uv sync --locked && uv run ruff format --check . && uv run ruff check . && uv run mypy && uv run pytest`.

Every new dependency goes in [`docs/dependencies.md`](docs/dependencies.md) first.

Releasing `@fastassert/mcp-test`: publish a GitHub release tagged `mcp-test-v<version>` (or `mcp-test-v<version>-rc.<n>`, published to npm under `next`) on a commit on `main`. The `npm-publish` workflow checks, packs and publishes it with provenance; `package.json` stays at `0.0.0`.
