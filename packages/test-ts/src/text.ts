/**
 * Makes untrusted text (server error messages, binary output) safe to put in a
 * test failure message: C0 controls except newline, DEL, C1 controls, bidi
 * controls and line/paragraph separators become JSON-style \uXXXX escapes, and
 * the result is cut to `max` characters plus an ellipsis.
 */
export function escapeForMessage(s: string, max: number): string {
  let out = "";
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    const control =
      (c < 0x20 && c !== 0x0a) ||
      (c >= 0x7f && c <= 0x9f) ||
      c === 0x200e ||
      c === 0x200f ||
      (c >= 0x202a && c <= 0x202e) ||
      (c >= 0x2066 && c <= 0x2069) ||
      c === 0x2028 ||
      c === 0x2029;
    out += control ? "\\u" + c.toString(16).padStart(4, "0") : ch;
    if (out.length > max) return out.slice(0, max) + "\u2026";
  }
  return out;
}
