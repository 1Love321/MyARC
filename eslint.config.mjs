import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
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
  globalIgnores([".next/**", "out/**", "coverage/**", "playwright-report/**", "test-results/**", "next-env.d.ts", "docs/**"]),
]);
