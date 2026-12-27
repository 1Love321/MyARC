import { randomInt } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { addMember, ensurePosition, givePosition, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";
import { totp } from "./support/totp.ts";
import { addAuthenticator } from "./support/webauthn.ts";

// Strong sign-in for administrators and the treasurer (P0-07, docs/specs/strong-sign-in.md).
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const t = messages.security;

let clubId: string;

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
});

// Better Auth rate-limits per client address; each test is its own client.
test.beforeEach(async ({ page }) => {
  const octet = () => randomInt(1, 255);
  await page.setExtraHTTPHeaders({ "x-forwarded-for": `10.${octet()}.${octet()}.${octet()}` });
});

async function expectAccessible(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
  expect(results.violations).toEqual([]);
}

const heading = (page: Page) => page.getByRole("heading", { level: 1, name: t.title });

test("a member who doesn't need strong sign-in isn't asked", async ({ page }) => {
  await signIn(page, await addMember(clubId, "member"), { strong: false });
  await expect(page.getByRole("heading", { level: 1, name: messages.dashboard.title })).toBeVisible();
  await page.goto("/account/security");
  await expect(heading(page)).toBeVisible();
  await expect(page.getByText(t.neededTitle)).toHaveCount(0);
  await expectAccessible(page);
});

test("a member given the Treasurer position mid-session is sent to sign-in security on their next page", async ({ page }) => {
  const email = await addMember(clubId, "member");
  await signIn(page, email, { strong: false });
  await expect(page.getByRole("heading", { level: 1, name: messages.dashboard.title })).toBeVisible();
  // The setting compares names without case; each run spells it its own way, so parallel runs
  // don't hand one Treasurer position back and forth. No role is granted to it: the name alone counts.
  const name = [..."treasurer"].map((char, i) => (i === 0 || randomInt(2) ? char.toUpperCase() : char)).join("");
  await givePosition(clubId, await ensurePosition(clubId, name), email);
  await page.goto("/officers/history");
  await expect(page).toHaveURL(/\/account\/security$/);
  await expect(page.getByText(t.neededTitle)).toBeVisible();
  await expectAccessible(page);
});

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`sign-in security, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("an administrator signed in with a code adds a first passkey, then uses it next time", async ({ page, context }, info) => {
      const shot = (step: string) => `screenshots/security-${step}-${info.project.name}-${colorScheme}.png`;
      const authenticator = await addAuthenticator(context, page);
      const email = await addMember(clubId, "administrator", "Sample Administrator");
      await signIn(page, email, { strong: false });
      await expect(page).toHaveURL(/\/account\/security$/);
      await expect(page.getByText(t.neededTitle)).toBeVisible();
      await expectAccessible(page);
      await page.screenshot({ path: shot("needed"), fullPage: true });
      // Officer pages, and the dashboard, send them back here.
      await page.goto("/admin");
      await expect(page).toHaveURL(/\/account\/security$/);

      await expect(page.getByText(t.neededSetUpBody)).toBeVisible();
      await page.getByRole("link", { name: t.addPasskey }).click();
      await expect(page).toHaveURL(/\/account\/passkeys$/);
      await page.waitForLoadState("networkidle");
      await page.getByRole("button", { name: messages.passkeys.add }).click();
      await expect(page.getByRole("status").filter({ hasText: messages.passkeys.addedTitle })).toBeVisible();
      expect(await authenticator.credentials()).toHaveLength(1);
      // Their first passkey made this session strong.
      await page.goto("/admin");
      await expect(page).toHaveURL(/\/admin$/);

      // Next time, with only a code, they use the passkey. The sign-in page's autofill request is
      // refused: the virtual authenticator would answer it at once and sign in with the passkey.
      await context.clearCookies();
      await page.route("**/api/auth/passkey/generate-authenticate-options", (route) => route.fulfill({ status: 500, body: "{}" }), {
        times: 1,
      });
      await signIn(page, email, { strong: false });
      await expect(page).toHaveURL(/\/account\/security$/);
      await expect(page.getByText(t.neededUsePasskeyBody)).toBeVisible();
      await expect(page.getByRole("link", { name: t.addPasskey })).toHaveCount(0);
      await expect(page.getByRole("button", { name: t.setUpApp })).toHaveCount(0);
      await expectAccessible(page);
      await page.screenshot({ path: shot("use-passkey"), fullPage: true });
      await page.waitForLoadState("networkidle");
      await page.getByRole("button", { name: t.usePasskey }).click();
      await expect(page.getByRole("heading", { level: 2, name: t.doneTitle })).toBeFocused();
      await expectAccessible(page);
      await page.screenshot({ path: shot("done"), fullPage: true });
      await page.getByRole("link", { name: t.goToDashboard }).click();
      await page.waitForURL("/");
      await page.goto("/admin");
      await expect(page).toHaveURL(/\/admin$/);
    });

    test("an administrator sets up an authenticator app, sees backup codes once, and uses one next time", async ({ page, context }, info) => {
      const shot = (step: string) => `screenshots/security-${step}-${info.project.name}-${colorScheme}.png`;
      const email = await addMember(clubId, "administrator", "Sample Administrator");
      await signIn(page, email, { strong: false });
      await expect(page).toHaveURL(/\/account\/security$/);
      await page.waitForLoadState("networkidle");
      await page.getByRole("button", { name: t.setUpApp }).click();
      // Focus moves to the setup steps that replaced the button.
      await expect(page.getByRole("heading", { level: 3, name: t.setupHeading })).toBeFocused();
      const key = (await page.getByText(t.setupStepKey).locator("xpath=following-sibling::p[1]").textContent())!.replace(/\s/g, "");
      expect(key).toMatch(/^[A-Z2-7]+$/);
      await expect(page.getByRole("link", { name: t.openSetupLink })).toHaveAttribute("href", /^otpauth:\/\/totp\//);
      // An empty code says so under the field.
      await page.getByRole("button", { name: t.turnOn }).click();
      await expect(page.getByText(t.appCodeEmpty)).toBeVisible();
      const field = page.getByLabel(t.appCodeLabel);
      await expect(field).toHaveAttribute("autocomplete", "one-time-code");
      await expectAccessible(page);
      await page.screenshot({ path: shot("app-setup"), fullPage: true });

      await field.fill(totp(key) === "000000" ? "111111" : "000000");
      await page.getByRole("button", { name: t.turnOn }).click();
      await expect(field).toHaveAttribute("aria-invalid", "true");
      await expect(page.getByText(t.wrongCode)).toBeVisible();
      await field.fill(totp(key));
      await page.getByRole("button", { name: t.turnOn }).click();
      const codes = page.getByRole("region", { name: t.backupCodesHeading }).getByRole("listitem");
      await expect(codes).toHaveCount(10);
      const backupCode = (await codes.first().textContent())!.trim();
      await expectAccessible(page);
      await page.screenshot({ path: shot("backup-codes"), fullPage: true });
      await expect(page.getByRole("heading", { level: 2, name: t.backupCodesHeading })).toBeFocused();
      await page.getByRole("link", { name: t.savedCodes }).click();
      await page.waitForURL("/");
      // Shown once: the page doesn't show them again.
      await page.goto("/account/security");
      await expect(page.getByText(t.appIsOn)).toBeVisible();
      await expect(page.getByText(backupCode)).toHaveCount(0);

      await context.clearCookies();
      await signIn(page, email, { strong: false });
      await expect(page).toHaveURL(/\/account\/security$/);
      await page.waitForLoadState("networkidle");
      await page.getByRole("button", { name: t.useBackupCode }).click();
      await page.getByLabel(t.backupCodeLabel).fill(backupCode);
      await page.getByRole("button", { name: t.checkCode }).click();
      await expect(page.getByRole("heading", { level: 2, name: t.doneTitle })).toBeFocused();
      await page.getByRole("link", { name: t.goToDashboard }).click();
      await page.waitForURL("/");
      await page.goto("/admin");
      await expect(page).toHaveURL(/\/admin$/);
    });
  });
}
