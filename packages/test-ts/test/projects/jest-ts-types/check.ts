// Typechecked only (never run): a CJS Jest TypeScript project under
// moduleResolution node10, which ignores package.json "exports".
// TS 6 deprecates node10 (hence ignoreDeprecations "6.0" in tsconfig.json,
// which TS 5.x rejects) and TS 7 removes it: revisit this fixture and the
// top-level "main"/"types" then.
import { surface } from "@fastassert/mcp-test";

declare const matchers: jest.Matchers<void>;
export const pending: Promise<void> = matchers.toMatchLockfile();
export const api: typeof surface = surface;
