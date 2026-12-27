import { randomInt } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { formatDate } from "../src/lib/format.ts";
import { getSetting } from "../src/lib/settings/index.ts";
import { addMember, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// Passkeys (P0-07, docs/specs/passkeys.md), with Chromium's virtual authenticator.
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const t = messages.passkeys;
const cards = (page: Page) => page.getByRole("region", { name: t.listHeading }).getByRole("listitem");

let clubId: string;

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
});

// Better Auth rate-limits per client address; each test is its own client.
test.beforeEach(async ({ page }) => {
  const octet = () => randomInt(1, 255);
  await page.setExtraHTTPHeaders({ "x-forwarded-for": `10.${octet()}.${octet()}.${octet()}` });
});

/** A platform authenticator that holds discoverable passkeys and answers every prompt. */
async function addAuthenticator(context: BrowserContext, page: Page) {
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  return {
    setUserVerified: (isUserVerified: boolean) => cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified }),
    credentials: async () => (await cdp.send("WebAuthn.getCredentials", { authenticatorId })).credentials,
  };
}

/** Opens the page and waits until React has taken it over, so typing and presses aren't lost. */
async function openPasskeys(page: Page) {
  await page.goto("/account/passkeys");
  await page.waitForLoadState("networkidle");
}

async function expectAccessible(page: Page) {
  // Settled, not all: a transition cut short (focus moving into the dialog) rejects its promise.
  await page.evaluate(() => Promise.allSettled(document.getAnimations().map((animation) => animation.finished)));
  const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
  expect(results.violations).toEqual([]);
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`passkeys page, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("adds, renames and removes a passkey, and axe passes", async ({ page, context }, info) => {
      const shot = (step: string) => `screenshots/passkeys-${step}-${info.project.name}-${colorScheme}.png`;
      const authenticator = await addAuthenticator(context, page);
      await signIn(page, await addMember(clubId));

      await openPasskeys(page);
      await expect(page.getByRole("heading", { level: 1, name: t.title })).toBeVisible();
      await expect(page.getByText(t.empty)).toBeVisible();
      await expectAccessible(page);
      await page.screenshot({ path: shot("empty"), fullPage: true });

      await page.getByLabel(t.nameLabel).fill("Sample laptop");
      await page.getByRole("button", { name: t.add }).click();
      await expect(page.getByRole("status").filter({ hasText: t.addedTitle })).toBeVisible();
      const card = cards(page).filter({ hasText: "Sample laptop" });
      await expect(card).toBeVisible();
      // The date added is shown in the club's time zone.
      const today = formatDate(new Date(), { timeZone: await getSetting(clubId, "club.timeZone") });
      await expect(card).toContainText(t.added.replace("{date}", today));
      expect(await authenticator.credentials()).toHaveLength(1);
      await expectAccessible(page);
      await page.screenshot({ path: shot("list"), fullPage: true });

      await card.getByRole("button", { name: "Rename passkey Sample laptop" }).click();
      // The card no longer shows the name as text once it is a field.
      const editing = cards(page).filter({ has: page.getByLabel(t.nameLabel) });
      const field = editing.getByLabel(t.nameLabel);
      await expect(field).toBeFocused();
      await expect(field).toHaveValue("Sample laptop");
      await field.fill("Sample tablet");
      await editing.getByRole("button", { name: t.cancel }).click();
      await expect(page.getByRole("heading", { level: 3, name: "Sample laptop" })).toBeVisible();
      // Focus goes back to the Rename button the field replaced.
      await expect(card.getByRole("button", { name: "Rename passkey Sample laptop" })).toBeFocused();
      await card.getByRole("button", { name: "Rename passkey Sample laptop" }).click();
      await field.fill("Sample phone");
      await editing.getByRole("button", { name: t.saveName }).click();
      const renamed = cards(page).filter({ hasText: "Sample phone" });
      await expect(renamed.getByRole("status").filter({ hasText: t.renamedTitle })).toBeVisible();
      await expect(renamed.getByRole("button", { name: "Rename passkey Sample phone" })).toBeFocused();

      const remove = page.getByRole("button", { name: "Remove passkey Sample phone" });
      await remove.click();
      const dialog = page.getByRole("alertdialog", { name: "Remove the passkey Sample phone?" });
      await expect(dialog.getByRole("button", { name: t.keep })).toBeFocused();
      await expectAccessible(page);
      await page.screenshot({ path: shot("remove") });
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(page.getByRole("heading", { level: 3, name: "Sample phone" })).toBeVisible();

      await remove.click();
      await dialog.getByRole("button", { name: t.removeConfirm }).click();
      const removed = page.getByRole("status").filter({ hasText: t.removedTitle });
      await expect(removed).toBeVisible();
      // The Remove button went with the passkey, so focus is on the message that replaced it.
      await expect(removed.locator("..")).toBeFocused();
      await expect(page.getByText(t.empty)).toBeVisible();
    });
  });
}

test("sends someone who isn't signed in to the sign-in page", async ({ page }) => {
  await page.goto("/account/passkeys");
  await page.waitForURL("/sign-in");
});

test("says a passkey couldn't be added when the server fails", async ({ page, context }) => {
  await addAuthenticator(context, page);
  await signIn(page, await addMember(clubId));
  await openPasskeys(page);
  await page.route("**/api/auth/passkey/verify-registration", (route) => route.fulfill({ status: 500, body: "{}" }));
  await page.getByRole("button", { name: t.add }).click();
  await expect(page.getByRole("alert").filter({ hasText: t.addFailedTitle })).toBeVisible();
  await expect(page.getByText(t.empty)).toBeVisible();
});

test("names a passkey added without a name for the day it was added", async ({ page, context }) => {
  await addAuthenticator(context, page);
  await signIn(page, await addMember(clubId));
  await openPasskeys(page);
  await page.getByRole("button", { name: t.add }).click();
  const today = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" }).format(new Date());
  await expect(page.getByRole("heading", { level: 3, name: t.defaultName.replace("{date}", today) })).toBeVisible();
});

test("shows a failed removal inside the dialog and keeps the passkey", async ({ page, context }) => {
  await addAuthenticator(context, page);
  await signIn(page, await addMember(clubId));
  await openPasskeys(page);
  await page.getByRole("button", { name: t.add }).click();
  await page.route("**/api/auth/passkey/delete-passkey", (route) => route.fulfill({ status: 500, body: "{}" }));
  await cards(page).getByRole("button", { name: /^Remove passkey/ }).click();
  const dialog = page.getByRole("alertdialog");
  await page.unroute("**/api/auth/passkey/delete-passkey");
  // Slow, then failing: while it runs, the dialog says so and can't be closed.
  await page.route("**/api/auth/passkey/delete-passkey", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.fulfill({ status: 500, body: "{}" });
  });
  await dialog.getByRole("button", { name: t.removeConfirm }).click();
  await expect(dialog.getByRole("status")).toHaveText(t.removing);
  await page.keyboard.press("Escape");
  await dialog.getByRole("button", { name: t.keep }).click({ force: true });
  await page.mouse.click(5, 5);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("alert")).toHaveText(t.removeFailed);
  await dialog.getByRole("button", { name: t.keep }).click();
  await expect(cards(page)).toHaveCount(1);
});

test("says when the device already has a passkey here", async ({ page, context }) => {
  await addAuthenticator(context, page);
  await signIn(page, await addMember(clubId));
  await openPasskeys(page);
  await page.getByRole("button", { name: t.add }).click();
  await expect(page.getByRole("status").filter({ hasText: t.addedTitle })).toBeVisible();
  await page.getByRole("button", { name: t.add }).click();
  await expect(page.getByRole("alert").filter({ hasText: t.duplicateTitle })).toBeVisible();
  await expect(cards(page)).toHaveCount(1);
});

test("says no passkey was added when the prompt is not completed", async ({ page, context }) => {
  const authenticator = await addAuthenticator(context, page);
  await signIn(page, await addMember(clubId));
  await openPasskeys(page);
  // Without the screen lock check that every passkey needs, the browser refuses, as when the prompt is closed.
  await authenticator.setUserVerified(false);
  await page.getByRole("button", { name: t.add }).click();
  await expect(page.getByRole("alert").filter({ hasText: t.cancelledTitle })).toBeVisible();
  await expect(page.getByText(t.empty)).toBeVisible();
});

test("says while a passkey is being added, and stops a name at 60 characters", async ({ page, context }) => {
  await addAuthenticator(context, page);
  await signIn(page, await addMember(clubId));
  await openPasskeys(page);
  await page.getByLabel(t.nameLabel).pressSequentially("x".repeat(61));
  await expect(page.getByLabel(t.nameLabel)).toHaveValue("x".repeat(60));
  await page.getByLabel(t.nameLabel).fill("Sample laptop");
  await page.route("**/api/auth/passkey/verify-registration", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 500));
    await route.continue();
  });
  await page.getByRole("button", { name: t.add }).click();
  await expect(page.getByRole("region", { name: t.addHeading }).getByRole("status")).toHaveText(t.adding);
  await expect(page.getByRole("heading", { level: 3, name: "Sample laptop" })).toBeVisible();
});
