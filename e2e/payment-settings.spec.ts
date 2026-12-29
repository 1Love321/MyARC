import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import feeGuidance from "../src/lib/payments/fee-guidance.json" with { type: "json" };
import { setSetting } from "../src/lib/settings/index.ts";
import { addMember, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// WCAG 2.2 AA is the floor (ADR 0013). Sample keys only; no test calls a payment processor.
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const p = messages.paymentSettings;
const stripe = p.providers.stripe;
const SECRET_KEY = "sk_test_SAMPLEonlyN0CALL";
const WEBHOOK_SECRET = "whsec_SAMPLEonlyN0CALL";
const withName = (text: string) => text.replaceAll("{provider}", stripe.name);

let clubId: string;
let origin: string;

test.beforeAll(async ({ baseURL }) => {
  origin = new URL(baseURL!).origin;
  clubId = await seedClub(origin);
});

async function expectAccessible(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));
  const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
  expect(results.violations).toEqual([]);
}

const shot = (page: Page, screen: string, project: string, theme: string) =>
  page.screenshot({ path: `screenshots/${screen}-${project}-${theme}.png`, fullPage: true });

// The page has a section per processor; Stripe's is the region named after it.
const stripeRegion = (page: Page) => page.getByRole("region", { name: stripe.name, exact: true });
const secretField = (page: Page) => page.getByLabel(stripe.fields.secretKey.label, { exact: true });
const webhookField = (page: Page) => page.getByLabel(stripe.fields.webhookSecret.label, { exact: true });

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`payment settings, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("the treasurer finds Payments in the menu and a fee note for each processor", async ({ page }, info) => {
      await signIn(page, await addMember(clubId, "treasurer"));
      await page.getByRole("link", { name: messages.nav.payments, includeHidden: true }).first().waitFor({ state: "attached" });
      await page.goto("/admin/payments");
      await expect(page.getByRole("heading", { level: 1, name: p.title })).toBeVisible();

      // One fee note per processor, each with its own fee page and date, and no figure.
      for (const [name, entry] of Object.entries(feeGuidance)) {
        const words = p.providers[name as keyof typeof p.providers];
        const heading = page.getByRole("heading", { level: 3, name: p.feeHeading.replace("{provider}", words.name) });
        await expect(heading).toBeVisible();
        const note = page.locator("div", { has: heading }).last();
        await expect(note.getByRole("link", { name: words.feeLink })).toHaveAttribute("href", entry.source);
        const date = new Date(`${entry.date}T00:00:00Z`).toLocaleDateString("en-US", { dateStyle: "medium", timeZone: "UTC" });
        await expect(note).toContainText(p.feeDate.replace("{date}", date));
        // No fee figure: no percentage, no dollar amount, no decimal.
        await expect(note.getByText(words.fee)).not.toContainText(/%|\$\s?\d|\d\.\d/);
      }
      await expect(page.getByText(p.providers.paypal.fee)).toContainText("501(c)(3)");
      await expectAccessible(page);
      await shot(page, "payment-settings", info.project.name, colorScheme);
    });

    // Reads only, and saves nothing: the saving test below runs alongside.
    test("the treasurer sees Stripe's keys and webhook address, and the key errors", async ({ page }, info) => {
      await signIn(page, await addMember(clubId, "treasurer"));
      await page.goto("/admin/payments");
      await expect(page.getByRole("heading", { level: 2, name: stripe.name })).toBeVisible();
      await expect(page.getByText(`${origin}/api/payments/stripe/webhook`, { exact: true })).toBeVisible();
      await expect(stripeRegion(page).getByRole("button", { name: withName(p.copy) })).toBeVisible();
      // The tests' club address is localhost, which Stripe can't reach.
      await expect(stripeRegion(page).getByText(p.webhookLocalTitle)).toBeVisible();
      // PayPal has its own section with its four keys and webhook address.
      const paypal = page.getByRole("region", { name: p.providers.paypal.name, exact: true });
      const pf = p.providers.paypal.fields;
      for (const field of [pf.clientId, pf.clientSecret, pf.webhookId]) await expect(paypal.getByLabel(field.label, { exact: true })).toHaveValue("");
      // Where payments go is a choice, not a typed key.
      await expect(paypal.getByRole("button", { name: new RegExp(pf.environment.label) })).toBeVisible();
      await expect(paypal.getByText(`${origin}/api/payments/paypal/webhook`, { exact: true })).toBeVisible();
      await expect(secretField(page)).toHaveValue("");
      await expect(webhookField(page)).toHaveValue("");

      // A key in the wrong format saves nothing, keeps what was typed and links to the field.
      await secretField(page).fill("pk_test_SAMPLEonlyN0CALL");
      await webhookField(page).fill("not-a-secret");
      await page.getByRole("button", { name: withName(p.save) }).click();
      const summary = page.getByRole("alert").filter({ hasText: p.invalid });
      await expect(summary).toBeVisible();
      await expect(page.getByText(stripe.fields.secretKey.error)).toBeVisible();
      await expect(page.getByText(stripe.fields.webhookSecret.error)).toBeVisible();
      await expect(secretField(page)).toHaveValue("pk_test_SAMPLEonlyN0CALL");
      await summary.getByRole("link", { name: stripe.fields.secretKey.label }).click();
      await expect(secretField(page)).toBeFocused();
      await expectAccessible(page);
      await shot(page, "payment-settings-invalid", info.project.name, colorScheme);
    });

    test("someone without finance.post gets no menu item and no page", async ({ page }) => {
      await signIn(page, await addMember(clubId));
      await expect(page.getByRole("link", { name: messages.nav.payments, includeHidden: true })).toHaveCount(0);
      const response = await page.goto("/admin/payments");
      expect(response?.status()).toBe(404);
    });
  });
}

test("the treasurer saves Stripe's keys once and never sees them again", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Changes club settings; one project is enough.");
  await setSetting(clubId, "payments.credentials", {});
  await signIn(page, await addMember(clubId, "treasurer"));
  await page.goto("/admin/payments");
  await expect(stripeRegion(page).getByText(p.notConnected)).toBeVisible();

  // The webhook address copies with one press.
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await stripeRegion(page).getByRole("button", { name: withName(p.copy) }).click();
  await expect(stripeRegion(page).getByRole("status").filter({ hasText: p.copied })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${origin}/api/payments/stripe/webhook`);

  // Without saved keys the test asks for them and calls nothing.
  await page.getByRole("button", { name: withName(p.test) }).click();
  await expect(page.getByRole("alert").filter({ hasText: p.testFailed })).toContainText(p.testNotSaved);
  await expect(page.getByRole("alert").filter({ hasText: p.testFailed }).locator("..")).toBeFocused();

  await secretField(page).fill(SECRET_KEY);
  await webhookField(page).fill(WEBHOOK_SECRET);
  await page.getByRole("button", { name: withName(p.save) }).click();
  const saved = page.getByRole("status").filter({ hasText: withName(p.saved) });
  await expect(saved).toBeVisible();
  await expect(saved.locator("..")).toBeFocused();
  await expect(secretField(page)).toHaveValue("");

  await page.reload();
  await expect(stripeRegion(page).getByText(p.connected, { exact: true })).toBeVisible();
  await expect(stripeRegion(page).getByText(p.keySaved, { exact: false }).first()).toBeVisible();
  await expect(stripeRegion(page).getByText(p.keyNotSaved, { exact: false })).toHaveCount(0);
  expect(await page.content()).not.toContain("SAMPLEonly");
  await expectAccessible(page);
  await shot(page, "payment-settings-connected", info.project.name, "light");

  // A blank field keeps the saved key.
  await page.getByRole("button", { name: withName(p.save) }).click();
  await expect(page.getByRole("status").filter({ hasText: withName(p.saved) })).toBeVisible();
  await page.reload();
  await expect(stripeRegion(page).getByText(p.connected, { exact: true })).toBeVisible();

  // PayPal: a key in the wrong format or no choice of account saves nothing and names each field.
  const paypal = page.getByRole("region", { name: p.providers.paypal.name, exact: true });
  const pf = p.providers.paypal.fields;
  const savePayPal = paypal.getByRole("button", { name: p.save.replaceAll("{provider}", p.providers.paypal.name) });
  await paypal.getByLabel(pf.clientId.label, { exact: true }).fill("short");
  await savePayPal.click();
  await expect(paypal.getByRole("alert").filter({ hasText: p.invalid })).toBeVisible();
  await expect(paypal.getByText(pf.clientId.error)).toBeVisible();
  await expect(paypal.getByText(pf.environment.error)).toBeVisible();
  await expectAccessible(page);
  await shot(page, "payment-settings-paypal-invalid", info.project.name, "light");

  // Valid keys and the sandbox save; the choice of account stays visible, the secrets don't.
  await paypal.getByLabel(pf.clientId.label, { exact: true }).fill("SAMPLE-client-id-N0CALL");
  await paypal.getByLabel(pf.clientSecret.label, { exact: true }).fill("SAMPLE-client-secret-N0CALL");
  await paypal.getByLabel(pf.webhookId.label, { exact: true }).fill("1SAMPLE0WEBHOOK0ID");
  await paypal.getByRole("button", { name: new RegExp(pf.environment.label) }).click();
  await page.getByRole("option", { name: pf.environment.choices.sandbox }).click();
  await savePayPal.click();
  await expect(paypal.getByRole("status").filter({ hasText: p.saved.replaceAll("{provider}", p.providers.paypal.name) })).toBeVisible();
  await page.reload();
  await expect(paypal.getByText(p.connected, { exact: true })).toBeVisible();
  await expect(paypal.getByRole("button", { name: new RegExp(pf.environment.label) })).toContainText(pf.environment.choices.sandbox);
  expect(await page.content()).not.toContain("SAMPLE-client-secret");
  await expectAccessible(page);
  await setSetting(clubId, "payments.credentials", {});
});
