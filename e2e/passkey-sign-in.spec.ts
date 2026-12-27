import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { addMember, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";
import { addAuthenticator } from "./support/webauthn.ts";

// Sign in with a passkey (P0-07, docs/specs/passkeys.md, criteria 6 to 8).
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const t = messages.signIn;
const p = messages.passkeys;

let clubId: string;

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
});

/** Signs a new member in with a code, adds a passkey, and signs out by dropping the session cookie; returns their email. */
async function memberWithPasskey(page: Page): Promise<string> {
  const email = await addMember(clubId);
  await signIn(page, email);
  await page.goto("/account/passkeys");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: p.add }).click();
  await expect(page.getByRole("status").filter({ hasText: p.addedTitle })).toBeVisible();
  await page.context().clearCookies();
  return email;
}

/**
 * Opens the sign-in page with its autofill (conditional) request refused: the virtual authenticator
 * would otherwise answer it at once and sign in before the button is pressed.
 */
async function openSignIn(page: Page) {
  await page.route("**/api/auth/passkey/generate-authenticate-options", (route) => route.fulfill({ status: 500, body: "{}" }), {
    times: 1,
  });
  await page.goto("/sign-in");
  await page.waitForLoadState("networkidle");
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`sign-in with a passkey, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("signs in with a passkey and goes home, and axe passes", async ({ page, context }, info) => {
      await addAuthenticator(context, page);
      const email = await memberWithPasskey(page);
      await openSignIn(page);
      const button = page.getByRole("button", { name: t.passkey });
      await expect(button).toBeVisible();
      await page.evaluate(() => Promise.allSettled(document.getAnimations().map((animation) => animation.finished)));
      expect((await new AxeBuilder({ page }).withTags(wcagTags).analyze()).violations).toEqual([]);
      await page.screenshot({ path: `screenshots/sign-in-passkey-${info.project.name}-${colorScheme}.png`, fullPage: true });

      await button.click();
      await page.waitForURL("/");
      const session = await context.request.get("/api/auth/get-session");
      expect(((await session.json()) as { user: { email: string } }).user.email).toBe(email);
    });
  });
}

test("signs in from the email field's autofill where the browser offers passkeys there", async ({ page, context }) => {
  await addAuthenticator(context, page);
  const email = await memberWithPasskey(page);
  await page.goto("/sign-in");
  await expect(page.getByLabel(t.emailLabel)).toHaveAttribute("autocomplete", "email webauthn");
  expect(await page.evaluate(() => PublicKeyCredential.isConditionalMediationAvailable())).toBe(true);
  // The virtual authenticator picks the passkey from the autofill request itself, with no button pressed.
  await page.waitForURL("/");
  const session = await context.request.get("/api/auth/get-session");
  expect(((await session.json()) as { user: { email: string } }).user.email).toBe(email);
});

test("says no passkey was used when the prompt is not completed, and codes still work", async ({ page, context }) => {
  const authenticator = await addAuthenticator(context, page);
  const email = await memberWithPasskey(page);
  // Without the screen lock check every passkey needs, the browser refuses, as when the prompt is closed.
  await authenticator.setUserVerified(false);
  await openSignIn(page);
  await page.getByRole("button", { name: t.passkey }).click();
  await expect(page.getByRole("status").filter({ hasText: t.passkeyCancelledTitle })).toBeVisible();
  expect((await new AxeBuilder({ page }).withTags(wcagTags).analyze()).violations).toEqual([]);
  // The code sign-in is untouched.
  await page.getByLabel(t.emailLabel).fill(email);
  await page.getByRole("button", { name: t.sendCode }).click();
  await expect(page.getByRole("heading", { level: 1, name: t.codeTitle })).toBeFocused();
});

test("says a removed passkey didn't work", async ({ page, context }) => {
  await addAuthenticator(context, page);
  const email = await addMember(clubId);
  await signIn(page, email);
  await page.goto("/account/passkeys");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: p.add }).click();
  // Removed here but still on the device, as when someone removes it on another computer.
  await page.getByRole("button", { name: /^Remove passkey/ }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: p.removeConfirm }).click();
  await expect(page.getByRole("status").filter({ hasText: p.removedTitle })).toBeVisible();
  await page.context().clearCookies();
  await openSignIn(page);
  await page.getByRole("button", { name: t.passkey }).click();
  await expect(page.getByRole("alert").filter({ hasText: t.passkeyFailedTitle })).toBeVisible();
  await expect(page).toHaveURL(/\/sign-in$/);
  // The code sign-in still works.
  await page.getByLabel(t.emailLabel).fill(email);
  await page.getByRole("button", { name: t.sendCode }).click();
  await expect(page.getByRole("heading", { level: 1, name: t.codeTitle })).toBeFocused();
});
