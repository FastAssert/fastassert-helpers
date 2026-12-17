import { describe, expect, it } from "vitest";
import { escapeForMessage } from "./text.js";

const ESC = String.fromCharCode(0x1b);
const RLO = String.fromCharCode(0x202e);

describe("escapeForMessage", () => {
  it("escapes C0 and bidi controls", () => {
    const out = escapeForMessage("a" + ESC + "[31mb" + RLO + "c", 100);
    expect(out).not.toContain(ESC);
    expect(out).not.toContain(RLO);
    expect(out).toBe("a\\u001b[31mb\\u202ec");
  });
  it("escapes C1 controls and DEL", () => {
    const out = escapeForMessage(
      "x" + String.fromCharCode(0x85) + String.fromCharCode(0x7f),
      100,
    );
    expect(out).toBe("x\\u0085\\u007f");
  });
  it("keeps newlines", () => {
    expect(escapeForMessage("a\nb", 100)).toBe("a\nb");
  });
  it("cuts long text to max plus an ellipsis", () => {
    const out = escapeForMessage("y".repeat(1000), 512);
    expect(out.length).toBeLessThanOrEqual(513);
    expect(out.endsWith(String.fromCharCode(0x2026))).toBe(true);
  });
});
