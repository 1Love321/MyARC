import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import i18next from "eslint-plugin-i18next";
import jsxA11y from "eslint-plugin-jsx-a11y";

const dbConnection = {
  group: ["@/db/client", "@/db/client.ts", "**/db/client", "**/db/client.ts", "pg", "pg-pool", "postgres", "drizzle-orm/node-postgres"],
  message: "Use withClub from \"@/db\" so every query is scoped to a club.",
};
const backupDb = {
  group: ["@/db/backup", "@/db/backup.ts", "**/db/backup", "**/db/backup.ts"],
  message: "Only the worker's backup and restore reach the whole database.",
};
const jobQueue = {
  group: ["pg-boss", "pg-boss/*", "@/db/job-queue", "@/db/job-queue.ts", "**/db/job-queue", "**/db/job-queue.ts"],
  message: "Use enqueue and registerHandler from src/lib/jobs so every job is scoped to a club.",
};

const installDb = {
  group: ["@/db/install", "@/db/install.ts", "**/db/install", "**/db/install.ts"],
  message: "Only the installer in src/lib/install reads across clubs to create the club.",
};
const scratchDb = {
  group: ["@/db/scratch-database", "@/db/scratch-database.ts", "**/db/scratch-database", "**/db/scratch-database.ts"],
  message: "The scratch database is for tests only.",
};

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  // WCAG 2.2 AA is the floor (ADR 0013): every jsx-a11y recommended rule is an error.
  // The plugin is already registered by eslint-config-next, so only its rules are added here.
  { files: ["**/*.{jsx,tsx}"], rules: jsxA11y.flatConfigs.recommended.rules },
  // Only src/db may reach the database connection; everything else uses withClub from "@/db" (P0-10).
  // Only src/lib/jobs may reach pg-boss and its connection; everything else uses enqueue and registerHandler (P0-12).
  // Only src/worker may reach src/db/backup.ts, which works across every club (P0-14).
  {
    files: ["**/*.{ts,tsx,mts,js,mjs}"],
    ignores: ["src/db/**", "src/lib/jobs/**", "src/worker/**", "src/lib/install/**", "**/*.test.{ts,tsx}"],
    rules: { "no-restricted-imports": ["error", { patterns: [dbConnection, jobQueue, backupDb, installDb, scratchDb] }] },
  },
  // The installer may use src/db/install.ts; tests may also use the scratch database.
  {
    files: ["src/lib/install/**/*.{ts,tsx,mts,js,mjs}"],
    ignores: ["**/*.test.{ts,tsx}"],
    rules: { "no-restricted-imports": ["error", { patterns: [dbConnection, jobQueue, backupDb, scratchDb] }] },
  },
  {
    files: ["**/*.test.{ts,tsx}"],
    ignores: ["src/db/**", "src/lib/jobs/**", "src/worker/**"],
    rules: { "no-restricted-imports": ["error", { patterns: [dbConnection, jobQueue, backupDb] }] },
  },
  {
    files: ["src/worker/**/*.{ts,tsx,mts,js,mjs}"],
    rules: { "no-restricted-imports": ["error", { patterns: [dbConnection, jobQueue] }] },
  },
  {
    files: ["src/db/**/*.{ts,tsx,mts,js,mjs}"],
    rules: { "no-restricted-imports": ["error", { patterns: [{ group: ["pg-boss", "pg-boss/*"], message: jobQueue.message }] }] },
  },
  {
    files: ["src/lib/jobs/**/*.{ts,tsx,mts,js,mjs}"],
    rules: { "no-restricted-imports": ["error", { patterns: [dbConnection, backupDb] }] },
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
