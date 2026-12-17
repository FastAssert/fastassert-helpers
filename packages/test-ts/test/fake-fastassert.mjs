// Fake `fastassert` for the helper's tests. Tests copy it next to a
// `#!<node>` line (test/fake.ts), so it runs without node on PATH.
//
// Every call appends JSON lines to $FAKE_LOG: {phase:"start", pid, argv, cwd, t}
// at once, and {phase:"end", pid, t, stdin} on a normal exit.
// Behaviour, keyed by subcommand ("version") or subcommand:role ("audit:viewer"),
// most specific key first:
//   FAKE_EXIT    JSON map of exit codes (default 0)
//   FAKE_STDOUT  JSON map of text for stdout; FAKE_STDERR the same for stderr
//   FAKE_SLEEP   JSON map of milliseconds to sleep before answering
//   FAKE_IGNORE_TERM=1   ignore SIGTERM (so only SIGKILL stops it)
//   FAKE_FLOOD=<bytes>   print that many "x" to stdout
//   FAKE_NO_READ=1       never read stdin
//   FAKE_GRANDCHILD=1    leave a child that holds stdout/stderr open for 6 s
//   FAKE_ENV_KEYS=A,B    the start record gets env: {A: value or null, ...}
// `version --json` prints FAKE_PRODUCT_JSON (default the fastassert-mcp
// product line) unless FAKE_STDOUT has a "version" key.
import { spawn } from "node:child_process";
import { appendFileSync } from "node:fs";

const argv = process.argv.slice(2);
const sub = argv[0] ?? "";
const roleArg = argv.find((a) => a.startsWith("--role="));
const keys = roleArg ? [sub + ":" + roleArg.slice(7), sub] : [sub];
const pick = (name) => {
  const raw = process.env[name];
  if (!raw) return undefined;
  const map = JSON.parse(raw);
  for (const k of keys) if (k in map) return map[k];
  return undefined;
};
const log = (rec) => {
  if (process.env.FAKE_LOG) {
    appendFileSync(process.env.FAKE_LOG, JSON.stringify(rec) + "\n");
  }
};
const envKeys = process.env.FAKE_ENV_KEYS
  ? process.env.FAKE_ENV_KEYS.split(",")
  : [];
log({
  phase: "start",
  pid: process.pid,
  argv,
  cwd: process.cwd(),
  t: Date.now(),
  ...(envKeys.length > 0 && {
    env: Object.fromEntries(envKeys.map((k) => [k, process.env[k] ?? null])),
  }),
});
if (process.env.FAKE_IGNORE_TERM === "1") process.on("SIGTERM", () => {});

const readStdin = () =>
  new Promise((resolve) => {
    if (process.env.FAKE_NO_READ === "1") return resolve("");
    const chunks = [];
    process.stdin.on("data", (c) => chunks.push(c));
    process.stdin.on("end", () =>
      resolve(Buffer.concat(chunks).toString("utf8")),
    );
    process.stdin.on("error", () => resolve(""));
  });

const stdin = await readStdin();
if (process.env.FAKE_GRANDCHILD === "1") {
  // A descendant that keeps our stdout and stderr open after we exit.
  const g = spawn(process.execPath, ["-e", "setTimeout(() => {}, 6000)"], {
    stdio: ["ignore", "inherit", "inherit"],
  });
  log({ phase: "grandchild", pid: g.pid, t: Date.now() });
  g.unref();
}
const sleep = pick("FAKE_SLEEP");
if (sleep) await new Promise((r) => setTimeout(r, sleep));
let out = pick("FAKE_STDOUT");
if (out === undefined && sub === "version") {
  out =
    process.env.FAKE_PRODUCT_JSON ??
    '{"product":"fastassert-mcp","version":"0.1.0"}';
}
if (process.env.FAKE_FLOOD)
  process.stdout.write("x".repeat(Number(process.env.FAKE_FLOOD)));
if (out !== undefined) process.stdout.write(out);
const err = pick("FAKE_STDERR");
if (err !== undefined) process.stderr.write(err);
log({ phase: "end", pid: process.pid, t: Date.now(), stdin });
process.exitCode = pick("FAKE_EXIT") ?? 0;
