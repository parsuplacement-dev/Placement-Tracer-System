import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

const eslintConfig = defineConfig([
  ...tseslint.configs.recommended,
  globalIgnores([
    "coverage/**",
    "dist/**",
    "node_modules/**",
    "server-build/**",
    ".vercel/**",
  ]),
]);

export default eslintConfig;
