import { existsSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";
import { MAIL_HTTP_PORT } from "./e2e/support/mail-capture.ts";

const port = 3100;
const isCI = Boolean(process.env.CI);

// Claude Code cloud sessions ship one pre-installed Chromium and block browser downloads.
// Use it there; everywhere else (CI, Windows, macOS) Playwright uses its own browser.
const cloudChromium = "/opt/pw-browsers/chromium";
const executablePath = !isCI && existsSync(cloudChromium) ? cloudChromium : undefined;
const launchOptions = executablePath ? { executablePath } : {};

// The app runs in production mode, which has no default database; use the development one (CLAUDE.md).
process.env.DATABASE_URL ||= "postgres://myarc:myarc-dev-only@localhost:5432/myarc";

// The app and the tests need the same master key. Without MYARC_KEY_PATH, one is made for the run.
if (!process.env.MYARC_KEY_PATH) {
  const keyPath = join(tmpdir(), "myarc-e2e-master-key");
  if (!existsSync(keyPath)) writeFileSync(keyPath, randomBytes(32).toString("base64"), { mode: 0o600 });
  process.env.MYARC_KEY_PATH = keyPath;
}

const clubLogoTest = /sign-in-club-logo\.spec\.ts$/;
const brandingTest = /branding\.spec\.ts$/;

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
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], launchOptions }, testIgnore: [clubLogoTest, brandingTest] },
    { name: "phone", use: { ...devices["Pixel 7"], launchOptions }, testIgnore: [clubLogoTest, brandingTest] },
    // The club-logo test changes the club's logo, so it runs after every other test.
    { name: "desktop-logo", use: { ...devices["Desktop Chrome"], launchOptions }, testMatch: clubLogoTest, dependencies: ["desktop", "phone"] },
    // After desktop-logo, so the two never change the logo at the same time.
    { name: "phone-logo", use: { ...devices["Pixel 7"], launchOptions }, testMatch: clubLogoTest, dependencies: ["desktop-logo"] },
    // The branding test changes the club's name, colors and logo, so it runs last, one project at a time.
    { name: "desktop-branding", use: { ...devices["Desktop Chrome"], launchOptions }, testMatch: brandingTest, dependencies: ["phone-logo"] },
    { name: "phone-branding", use: { ...devices["Pixel 7"], launchOptions }, testMatch: brandingTest, dependencies: ["desktop-branding"] },
  ],
  webServer: [
    {
      command: `pnpm build && pnpm start --port ${port}`,
      url: `http://localhost:${port}`,
      reuseExistingServer: !isCI,
      timeout: 180_000,
    },
    {
      // Captures the sign-in code emails (e2e/support/mail-capture.ts).
      command: "node e2e/support/mail-capture.ts",
      url: `http://127.0.0.1:${MAIL_HTTP_PORT}/`,
      reuseExistingServer: !isCI,
    },
  ],
});
