import { matchLockfile } from "./matcher.js";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace jest {
    interface Matchers<R> {
      /** Writes this role's surface and fails unless `fastassert audit` accepts it. Always `await` it. */
      toMatchLockfile(): Promise<R>;
    }
  }
}

// Jest `setupFilesAfterEnv` (set by the preset): registers the matcher on the
// global `expect`.
const jestExpect = (
  globalThis as unknown as { expect: { extend(m: object): void } }
).expect;
jestExpect.extend({
  toMatchLockfile(this: { isNot?: boolean }, received: unknown) {
    return matchLockfile(received, { isNot: this.isNot === true });
  },
});
