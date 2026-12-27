import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import i18next from "eslint-plugin-i18next";
import jsxA11y from "eslint-plugin-jsx-a11y";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  // WCAG 2.2 AA is the floor (ADR 0013): every jsx-a11y recommended rule is an error.
  // The plugin is already registered by eslint-config-next, so only its rules are added here.
  { files: ["**/*.{jsx,tsx}"], rules: jsxA11y.flatConfigs.recommended.rules },
  // Only src/db may reach the database connection; everything else uses withClub from "@/db" (P0-10).
  {
    files: ["**/*.{ts,tsx,mts,js,mjs}"],
    ignores: ["src/db/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/db/client", "@/db/client.ts", "**/db/client", "**/db/client.ts", "pg", "pg-pool", "postgres", "drizzle-orm/node-postgres"],
              message: "Use withClub from \"@/db\" so every query is scoped to a club.",
            },
          ],
        },
      ],
    },
  },
  // Interface text comes from messages/en-US.json (P0-19): no literal text or user-facing
  // attribute (alt, title, aria-label, placeholder...) in JSX. Attributes listed here hold code, not text.
  {
    files: ["src/app/**/*.{jsx,tsx}", "src/ui/**/*.{jsx,tsx}"],
    plugins: { i18next },
    rules: {
      "i18next/no-literal-string": [
        "error",
        {
          mode: "jsx-only",
          "jsx-attributes": {
            exclude: [
              "className", "style", "type", "key", "id", "width", "height", "src", "href", "lang", "rel", "role",
              "htmlFor", "name", "method", "action", "target", "as", "sizes", "autoComplete", "inputMode", "data-.+",
              // Props of src/ui components and ARIA id references.
              "variant", "tone", "slot", "aria-describedby", "aria-labelledby", "aria-controls",
            ],
          },
        },
      ],
    },
  },
  globalIgnores([".next/**", "out/**", "coverage/**", "playwright-report/**", "test-results/**", "next-env.d.ts", "docs/**"]),
]);
