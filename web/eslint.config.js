// A conservative lint: ESLint's recommended rules only (real errors: undefined names, unreachable code, duplicate keys, unused
// variables), plus no eval-like calls. No style rules: formatting is not enforced here.
import js from "@eslint/js";
import globals from "globals";

export default [
  { ignores: ["dist/**", "dist-csp/**", "node_modules/**", "public/ocr/**", "fixtures/**", "coverage/**"] },
  js.configs.recommended,
  {
    files: ["**/*.js", "**/*.mjs"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: { ...globals.browser, ...globals.node, LanguageModel: "readonly" },
    },
    rules: {
      "no-eval": "error",
      "no-new-func": "error",
      "no-implied-eval": "error",
      "no-unused-vars": ["error", { args: "none", caughtErrors: "none", ignoreRestSiblings: true, varsIgnorePattern: "^_" }],
      "no-empty": ["error", { allowEmptyCatch: true }],
    },
  },
  {
    files: ["**/*.cjs"],
    languageOptions: { sourceType: "commonjs", globals: { ...globals.node } },
  },
];
