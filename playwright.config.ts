import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

const port = 3100;
const isCI = Boolean(process.env.CI);

// Claude Code cloud sessions ship one pre-installed Chromium and block browser downloads.
// Use it there; everywhere else (CI, Windows, macOS) Playwright uses its own browser.
const cloudChromium = "/opt/pw-browsers/chromium";
const executablePath = !isCI && existsSync(cloudChromium) ? cloudChromium : undefined;
const launchOptions = executablePath ? { executablePath } : {};

// The tests run against their own database, recreated and migrated before the server starts,
// so the installer always starts from a fresh install.
const e2eDatabase = new URL(process.env.DATABASE_URL ?? "postgres://myarc:myarc-dev-only@localhost:5432/myarc");
e2eDatabase.pathname = "/myarc_e2e";
const e2eKeyPath = "node_modules/.cache/myarc-e2e/master-key";
const installSpec = /install\.spec\.ts/;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  reporter: isCI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${port}`,
    trace: "off",
    launchOptions,
  },
  // A retry can't undo an install, so the wizard projects don't retry.
  // The phone walks the wizard, the desktop completes it, then every other test runs on the installed app.
  projects: [
    { name: "install-phone", testMatch: installSpec, retries: 0, use: { ...devices["Pixel 7"], launchOptions } },
    { name: "install-desktop", testMatch: installSpec, retries: 0, dependencies: ["install-phone"], use: { ...devices["Desktop Chrome"], launchOptions } },
    { name: "desktop", testIgnore: installSpec, dependencies: ["install-desktop"], use: { ...devices["Desktop Chrome"], launchOptions } },
    { name: "phone", testIgnore: installSpec, dependencies: ["install-desktop"], use: { ...devices["Pixel 7"], launchOptions } },
  ],
  webServer: {
    command: `node src/db/fresh-e2e-database.ts && pnpm db:migrate && pnpm build && pnpm start --port ${port}`,
    env: { DATABASE_URL: e2eDatabase.toString(), MYARC_KEY_PATH: e2eKeyPath },
    url: `http://localhost:${port}`,
    reuseExistingServer: !isCI,
    timeout: 180_000,
  },
});
