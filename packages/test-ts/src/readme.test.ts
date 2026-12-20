import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The README is what npm shows and freezes per published version (helpers#6): it must name every
// export, the supported runner and Node versions, and point at the full guide.
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const readme = read("../README.md");
const index = read("./index.ts");
const pkg = JSON.parse(read("../package.json")) as {
  homepage?: string;
  bugs?: unknown;
  engines: Record<string, string>;
  peerDependencies: Record<string, string>;
};

/** Every name src/index.ts exports, values and types alike. */
function exportedNames(src: string): string[] {
  const blocks = [...src.matchAll(/^export (?:type )?\{([^}]*)\}/gm)];
  // Any other export form would hide names from this parse.
  expect(src.match(/^export\b/gm)?.length).toBe(blocks.length);
  return blocks
    .flatMap((m) => m[1]!.split(","))
    .map((s) => s.trim().replace(/^type\s+/, ""))
    .filter((s) => s !== "");
}

/** The floor version of a ">=N" or ">=N.M" range. */
function floor(range: string): string {
  const m = /^>=(\d+(?:\.\d+)?)$/.exec(range);
  expect(m, `range ${range} is not >=N or >=N.M`).not.toBeNull();
  return m![1]!;
}

describe("README", () => {
  it("names every export of src/index.ts in its API section", () => {
    const names = exportedNames(index);
    expect(names.length).toBeGreaterThan(0);
    const at = readme.indexOf("\n## API\n");
    expect(at, "README has no ## API section").toBeGreaterThan(-1);
    const api = readme.slice(at).split(/\n## /)[1]!;
    for (const name of names) expect(api).toContain("`" + name + "`");
  });

  it("states the Node and runner versions package.json requires", () => {
    expect(readme).toContain(`Node ${floor(pkg.engines.node!)} or later`);
    for (const [name, range] of Object.entries(pkg.peerDependencies))
      expect(readme).toContain(`\`${name}\` ${floor(range)} or later`);
  });

  it("links the full guide, and only at the anchors the site keeps", () => {
    const urls = (
      readme.match(/https?:\/\/mcp\.fastassert\.ai[^\s)>]*/g) ?? []
    ).map((u) => u.replace(/[.,:;]+$/, ""));
    expect(urls).toContain("https://mcp.fastassert.ai/docs");
    const allowed = ["", "#ci", "#tune"].map(
      (a) => "https://mcp.fastassert.ai/docs" + a,
    );
    for (const u of urls) expect(allowed).toContain(u);
  });

  it("names the GitHub Action only as planned for v0.1.x", () => {
    const lines = readme.split("\n").filter((l) => /\baction\b/i.test(l));
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) {
      expect(l).toContain("planned");
      expect(l).toContain("v0.1.x");
    }
  });

  it("tells vitest 3.2 to 4 users to set skipLibCheck: true and keep own Matchers in .d.ts (#11)", () => {
    expect(readme).toContain(
      'On `vitest` 3.2 to 4, set `"skipLibCheck": true` in `tsconfig.json` (`tsc --init` and the Vite templates already do). Keep any `Matchers` augmentation of your own in a `.d.ts` file.',
    );
    expect(readme).not.toMatch(/TypeScript's default/i);
  });
});

describe("package.json", () => {
  // npm and Socket show these: the site, and where to report a bug (explicit, not left to npm to infer).
  it("names the site as its homepage and this repo's issues as its bug tracker", () => {
    expect(pkg.homepage).toBe("https://mcp.fastassert.ai");
    expect(pkg.bugs).toEqual({
      url: "https://github.com/FastAssert/fastassert-helpers/issues",
    });
  });

  it("accepts vitest 3.2+ and jest 29+ as optional peers (#11)", () => {
    expect(pkg.peerDependencies).toEqual({
      jest: ">=29",
      vitest: ">=3.2",
    });
  });
});
