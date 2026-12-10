import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// Complexity and type-safety limits from SIMPLIFY.md. Lower them; never raise them.
const strict = {
  files: ["**/*.ts", "**/*.tsx"],
  languageOptions: {
    parserOptions: {
      projectService: true,
      tsconfigRootDir: import.meta.dirname,
    },
  },
  rules: {
    complexity: ["error", 8],
    "max-depth": ["error", 3],
    "max-lines-per-function": [
      "error",
      { max: 50, skipBlankLines: true, skipComments: true },
    ],
    "max-lines": [
      "error",
      { max: 300, skipBlankLines: true, skipComments: true },
    ],
    "max-params": ["error", 3],
    "no-nested-ternary": "error",
    "no-else-return": "error",
    "no-param-reassign": "error",
    "prefer-const": "error",
    "@typescript-eslint/no-explicit-any": "error",
    "@typescript-eslint/no-non-null-assertion": "error",
    "@typescript-eslint/switch-exhaustiveness-check": "error",
    "@typescript-eslint/explicit-module-boundary-types": "error",
    "@typescript-eslint/no-unnecessary-condition": "error",
    "@typescript-eslint/strict-boolean-expressions": "error",
    "@typescript-eslint/no-floating-promises": "error",
  },
};

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  strict,
  // Ratchet: test scenarios are long by nature; size limits only.
  {
    files: ["**/*.test.ts", "src/test/**/*.ts"],
    rules: { "max-lines-per-function": "off", "max-lines": "off" },
  },
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts"]),
]);
