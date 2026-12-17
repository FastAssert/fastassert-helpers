import { readFileSync } from "node:fs";

export type GoldenName = "full" | "templates" | "empty";
export type Envelope = {
  stdinVersion: number;
  producer: { name: string; version: string };
  runId: string;
  server?: { name: string; version: string; protocolVersion: string };
  pages: Record<string, Record<string, unknown>[]>;
};

export const LISTS = {
  tools: "tools",
  prompts: "prompts",
  resources: "resources",
  resourceTemplates: "resourceTemplates",
} as const;

export function golden(name: GoldenName): Envelope {
  return JSON.parse(
    readFileSync(
      new URL(`./golden/${name}.stdin.json`, import.meta.url),
      "utf8",
    ),
  ) as Envelope;
}

/** Captured pages with `nextCursor` removed from every page but the last (C12). */
export function withoutInnerCursors(
  pages: Record<string, unknown>[],
): Record<string, unknown>[] {
  return pages.map((p, i) => {
    if (i === pages.length - 1) return p;
    const rest = { ...p };
    delete rest.nextCursor;
    return rest;
  });
}

/**
 * C12, per list: a list the golden has must equal it (inner cursors removed);
 * a list it lacks must be [] or pages whose array is empty.
 */
export function pagesMatchGolden(
  captured: Record<string, Record<string, unknown>[]>,
  want: Envelope,
): string[] {
  const problems: string[] = [];
  for (const key of Object.keys(LISTS)) {
    const got = withoutInnerCursors(captured[key] ?? []);
    const gold = want.pages[key];
    if (gold !== undefined) {
      if (JSON.stringify(got) !== JSON.stringify(gold))
        problems.push(`${key} differs`);
    } else if (
      !got.every(
        (p) => Array.isArray(p[key]) && (p[key] as unknown[]).length === 0,
      )
    ) {
      problems.push(`${key} should be empty`);
    }
  }
  return problems;
}
