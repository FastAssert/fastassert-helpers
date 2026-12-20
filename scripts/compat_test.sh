#!/usr/bin/env bash
# Packs packages/test-ts and installs the tarball without --legacy-peer-deps alongside real
# fastassert@0.1.2 across vitest 3.2.4, vitest 4.1.12 and jest 29.7.0 (#11). Verifies first-run
# lockfile creation, second-run match, third-run failure on a changed description, and tsc.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PKG="$ROOT/packages/test-ts"

fail() {
  echo "compat_test: FAIL: $*" >&2
  exit 1
}

if [ ! -f "$PKG/dist/index.js" ] || [ ! -f "$PKG/dist/cjs/index.js" ]; then
  echo "compat_test: build first: npm --prefix packages/test-ts run check" >&2
  exit 2
fi

WORK="$(mktemp -d "${TMPDIR:-/tmp}/mcp-test-compat.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT
trap 'rm -rf "$WORK"; exit 130' INT TERM

export npm_config_cache="$WORK/.npm-cache"
export npm_config_fund=false
export npm_config_audit=false
export npm_config_update_notifier=false

TGZ="$WORK/$(cd "$PKG" && npm pack --quiet --pack-destination "$WORK")"
[ -f "$TGZ" ] || fail "npm pack wrote no tarball at $TGZ"

COMMON_DEPS=(
  --ignore-scripts
  --before=2026-12-20
  fastassert@0.1.2
  "$TGZ"
  @modelcontextprotocol/sdk@1.32.2
  zod@4.6.7
  typescript@6.0.3
  @types/node@22.20.7
)

write_server() {
  local kind="$1" dir="$2" desc="$3"
  if [ "$kind" = esm ]; then
    cat >"$dir/server.js" <<EOF
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
export function createServer() {
  const s = new McpServer({ name: "compat", version: "1.0.0" });
  s.registerTool("ping", { description: "$desc" }, async () => ({ content: [] }));
  return s;
}
EOF
  else
    cat >"$dir/server.js" <<EOF
const { McpServer } = require("@modelcontextprotocol/sdk/server/mcp.js");
function createServer() {
  const s = new McpServer({ name: "compat", version: "1.0.0" });
  s.registerTool("ping", { description: "$desc" }, async () => ({ content: [] }));
  return s;
}
module.exports = { createServer };
EOF
  fi
}

verify_project() {
  local label="$1" kind="$2" dir="$3"
  shift 3
  local run_cmd=("$@")

  (cd "$dir" && unset CI GITHUB_ACTIONS SSH_AUTH_SOCK && "${run_cmd[@]}" >run1.log 2>&1) || {
    cat "$dir/run1.log" >&2
    fail "$label: first run failed"
  }
  [ -f "$dir/fastassert.lock" ] || fail "$label: fastassert.lock was not written"
  (cd "$dir" && unset CI GITHUB_ACTIONS SSH_AUTH_SOCK && "${run_cmd[@]}" >run2.log 2>&1) || {
    cat "$dir/run2.log" >&2
    fail "$label: second run failed"
  }
  write_server "$kind" "$dir" "Changed description."
  if (cd "$dir" && unset CI GITHUB_ACTIONS SSH_AUTH_SOCK && "${run_cmd[@]}" >run3.log 2>&1); then
    fail "$label: third run passed after tool description changed"
  fi
  grep -qF "changed ping: description" "$dir/run3.log" || {
    cat "$dir/run3.log" >&2
    fail "$label: third run failed, but did not report 'changed ping: description'"
  }
  (cd "$dir" && unset CI GITHUB_ACTIONS SSH_AUTH_SOCK && ./node_modules/.bin/tsc -p . >tsc.log 2>&1) || {
    cat "$dir/tsc.log" >&2
    fail "$label: tsc failed"
  }
}

run_vitest_case() {
  local ver="$1"
  local dir="$WORK/vitest-$ver"
  echo "compat_test: vitest@$ver"
  mkdir -p "$dir"
  cat >"$dir/package.json" <<'EOF'
{"name":"compat-vitest","version":"0.0.0","type":"module","private":true}
EOF
  write_server esm "$dir" "Ping the server."
  cat >"$dir/vitest.config.js" <<'EOF'
export default {
  test: {
    globalSetup: ["@fastassert/mcp-test/vitest/global"],
    setupFiles: ["@fastassert/mcp-test/vitest"],
  },
};
EOF
  cat >"$dir/surface.test.js" <<'EOF'
import { expect, it } from "vitest";
import { surface } from "@fastassert/mcp-test";
import { createServer } from "./server.js";

it("surface", async () => {
  await expect(surface(() => createServer())).toMatchLockfile();
});
EOF
  cp "$dir/surface.test.js" "$dir/types.test.ts"
  cat >"$dir/tsconfig.json" <<'EOF'
{
  "compilerOptions": {
    "strict": true,
    "noEmit": true,
    "module": "nodenext",
    "moduleResolution": "nodenext",
    "target": "es2022",
    "allowJs": true,
    "skipLibCheck": true,
    "types": ["node", "@fastassert/mcp-test/vitest"]
  },
  "files": ["types.test.ts"]
}
EOF

  (cd "$dir" && npm i -D "${COMMON_DEPS[@]}" "vitest@$ver" >install.log 2>&1) || {
    tail -20 "$dir/install.log" >&2
    fail "vitest@$ver: npm install failed"
  }
  verify_project "vitest@$ver" esm "$dir" ./node_modules/.bin/vitest run surface.test.js
}

run_jest_case() {
  local ver="$1" types_ver="$2"
  local dir="$WORK/jest-$ver"
  echo "compat_test: jest@$ver"
  mkdir -p "$dir"
  cat >"$dir/package.json" <<'EOF'
{"name":"compat-jest","version":"0.0.0","private":true}
EOF
  write_server cjs "$dir" "Ping the server."
  cat >"$dir/jest.config.js" <<'EOF'
module.exports = { preset: "@fastassert/mcp-test/jest" };
EOF
  cat >"$dir/surface.test.js" <<'EOF'
const { surface } = require("@fastassert/mcp-test");
const { createServer } = require("./server.js");

it("surface", async () => {
  await expect(surface(() => createServer())).toMatchLockfile();
});
EOF
  cat >"$dir/types.test.ts" <<'EOF'
import { surface } from "@fastassert/mcp-test";

it("surface", async () => {
  await expect(surface(() => ({} as never))).toMatchLockfile();
});
EOF
  cat >"$dir/tsconfig.json" <<'EOF'
{
  "compilerOptions": {
    "strict": true,
    "noEmit": true,
    "module": "commonjs",
    "moduleResolution": "node10",
    "ignoreDeprecations": "6.0",
    "target": "es2022",
    "skipLibCheck": false,
    "esModuleInterop": true,
    "types": ["node", "jest", "@fastassert/mcp-test/jest/types"]
  },
  "files": ["types.test.ts"]
}
EOF

  (cd "$dir" && npm i -D "${COMMON_DEPS[@]}" "jest@$ver" "@types/jest@$types_ver" >install.log 2>&1) || {
    tail -20 "$dir/install.log" >&2
    fail "jest@$ver: npm install failed"
  }
  verify_project "jest@$ver" cjs "$dir" ./node_modules/.bin/jest surface.test.js
}

run_vitest_case 3.2.4
run_vitest_case 4.1.12
run_jest_case 29.7.0 29.5.14

echo "compat_test: PASS (vitest 3.2.4, vitest 4.1.12, jest 29.7.0)"
