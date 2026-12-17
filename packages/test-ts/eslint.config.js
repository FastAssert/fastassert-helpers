import js from "@eslint/js";
import tseslint from "typescript-eslint";
import globals from "globals";

export default tseslint.config(
  { ignores: ["dist/", "test/projects/"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["*.js", "*.mjs", "test/**/*.mjs", "jest/*.cjs"],
    languageOptions: { globals: globals.node },
  },
);
