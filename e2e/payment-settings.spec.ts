import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import feeGuidance from "../src/lib/payments/fee-guidance.json" with { type: "json" };
import { setSetting } from "../src/lib/settings/index.ts";
import { addMember, SAMPLE_PAYMENT_INSTRUCTIONS, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// WCAG 2.2 AA is the floor (ADR 0013). Sample keys only; no test calls a payment processor.
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const p = messages.paymentSettings;
const stripe = p.providers.stripe;
const square = p.providers.square;
const SECRET_KEY = "sk_test_SAMPLEonlyN0CALL";
const WEBHOOK_SECRET = "whsec_SAMPLEonlyN0CALL";
const withName = (text: string) => text.replaceAll("{provider}", stripe.name);
// "Set up Stripe", or "Change Stripe settings" once the saving test has connected it.
const linkTo = (name: string) => new RegExp(`^(${p.setUp.replace("{provider}", name)}|${p.change.replace("{provider}", name)})$`);

let clubId: string;
let origin: string;

test.beforeAll(async ({ baseURL }) => {
  origin = new URL(baseURL!).origin;
  clubId = await seedClub(origin);
});

async function expectAccessible(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
  const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
  expect(results.violations).toEqual([]);
}

const shot = (page: Page, screen: string, project: string, theme: string) =>
  page.screenshot({ path: `screenshots/${screen}-${project}-${theme}.png`, fullPage: true });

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
      // Each registered processor links to its own page and says whether it is connected.
      const processors = page.getByRole("region", { name: p.processorsTitle });
      // Each links to its own page with its status; the saving test below may connect them meanwhile, so either status is right.
      for (const name of [stripe.name, p.providers.paypal.name, square.name]) {
        await expect(processors.getByRole("link", { name: linkTo(name) })).toBeVisible();
        await expect(processors.getByRole("listitem").filter({ hasText: new RegExp(linkTo(name).source.slice(1, -1)) })).toContainText(new RegExp(`${p.connected}|${p.notConnected}`));
      }
      await expect(page.getByRole("button", { name: withName(p.save) })).toHaveCount(0);
      await expectAccessible(page);
      await shot(page, "payment-settings", info.project.name, colorScheme);
    });

    // Reads only, and saves nothing: the saving test below runs alongside.
    test("the treasurer sees Stripe's keys and webhook address, and the key errors", async ({ page }, info) => {
      await signIn(page, await addMember(clubId, "treasurer"));
      await page.goto("/admin/payments");
      await page.getByRole("link", { name: linkTo(stripe.name) }).click();
      await expect(page).toHaveURL(/\/admin\/payments\/stripe$/);
      await expect(page.getByRole("heading", { level: 1, name: stripe.name })).toBeVisible();
      await expect(page.getByText(`${origin}/api/payments/stripe/webhook`, { exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: withName(p.copy) })).toBeVisible();
      // The tests' club address is localhost, which Stripe can't reach.
      await expect(page.getByText(p.webhookLocalTitle)).toBeVisible();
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

    test("the treasurer sees Square's four keys, its webhook address and how to test it", async ({ page }, info) => {
      await signIn(page, await addMember(clubId, "treasurer"));
      await page.goto("/admin/payments/square");
      await expect(page.getByRole("heading", { level: 1, name: square.name })).toBeVisible();
      await expect(page.getByText(`${origin}/api/payments/square/webhook`, { exact: true })).toBeVisible();
      const sf = square.fields;
      for (const field of [sf.accessToken, sf.locationId, sf.webhookSignatureKey]) await expect(page.getByLabel(field.label, { exact: true })).toHaveValue("");
      // Where payments go is a choice, not a typed key.
      await expect(page.getByRole("button", { name: new RegExp(sf.environment.label) })).toBeVisible();
      await expect(page.getByText(square.testIntro)).toBeVisible();
      await expect(page).toHaveTitle(new RegExp(`^${p.providerTitle.replace("{provider}", square.name)}`));
      // The location ID isn't secret, so it shows as it is typed; the token and signature key don't.
      await expect(page.getByLabel(square.fields.locationId.label, { exact: true })).toHaveAttribute("type", "text");
      await expect(page.getByLabel(square.fields.accessToken.label, { exact: true })).toHaveAttribute("type", "password");
      await expect(page.getByRole("button", { name: p.save.replace("{provider}", square.name) })).toBeVisible();
      await expect(page.getByRole("link", { name: p.backToList })).toHaveAttribute("href", "/admin/payments");
      await expectAccessible(page);
      await shot(page, "payment-settings-square", info.project.name, colorScheme);
    });

    test("the treasurer writes how to pay by Zelle, cash or check, with the keyboard alone", async ({ page }, info) => {
      await signIn(page, await addMember(clubId, "treasurer"));
      await page.goto("/admin/payments");
      const field = page.getByRole("textbox", { name: p.manualLabel });
      // Too long: nothing is saved, and the summary links to the field.
      await field.fill("x".repeat(2001));
      await field.press("Tab");
      await expect(page.getByRole("button", { name: p.manualSave })).toBeFocused();
      await page.keyboard.press("Enter");
      const summary = page.getByRole("alert").filter({ hasText: p.manualInvalid });
      await expect(summary).toBeVisible();
      // What was typed stays, so it can be shortened rather than typed again.
      await expect(field).toHaveValue("x".repeat(2001));
      await expectAccessible(page);
      await shot(page, "payment-settings-instructions-invalid", info.project.name, colorScheme);
      await summary.getByRole("link", { name: p.manualTooLong }).click();
      await expect(field).toBeFocused();

      await field.fill(`  ${SAMPLE_PAYMENT_INSTRUCTIONS}  `);
      await field.press("Tab");
      await expect(page.getByRole("button", { name: p.manualSave })).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("status").filter({ hasText: p.manualSaved })).toBeVisible();
      await expectAccessible(page);
      await shot(page, "payment-settings-instructions", info.project.name, colorScheme);
      // Saved trimmed, and shown again on the next visit; applicants read it on their status page (application-status.spec.ts).
      await page.reload();
      await expect(page.getByRole("textbox", { name: p.manualLabel })).toHaveValue(SAMPLE_PAYMENT_INSTRUCTIONS);
    });

    test("the treasurer sees PayPal's keys and webhook address on its own page", async ({ page }) => {
      await signIn(page, await addMember(clubId, "treasurer"));
      await page.goto("/admin/payments/paypal");
      await expect(page.getByRole("heading", { level: 1, name: p.providers.paypal.name })).toBeVisible();
      const pf = p.providers.paypal.fields;
      for (const field of [pf.clientId, pf.clientSecret, pf.webhookId]) await expect(page.getByLabel(field.label, { exact: true })).toHaveValue("");
      await expect(page.getByRole("button", { name: new RegExp(pf.environment.label) })).toBeVisible();
      await expect(page.getByText(`${origin}/api/payments/paypal/webhook`, { exact: true })).toBeVisible();
      await expectAccessible(page);
    });

    test("someone without finance.post gets no menu item and no page", async ({ page }) => {
      await signIn(page, await addMember(clubId));
      await expect(page.getByRole("link", { name: messages.nav.payments, includeHidden: true })).toHaveCount(0);
      for (const path of ["/admin/payments", "/admin/payments/stripe", "/admin/payments/square", "/admin/payments/paypal"]) {
        const response = await page.goto(path);
        expect(response?.status()).toBe(404);
      }
    });
  });
}

test("the treasurer saves Stripe's keys once and never sees them again", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Changes club settings; one project is enough.");
  await setSetting(clubId, "payments.credentials", {});
  const treasurer = await addMember(clubId, "treasurer");
  await signIn(page, treasurer);
  // A processor the app doesn't have has no page.
  expect((await page.goto("/admin/payments/nope"))?.status()).toBe(404);
  await page.goto("/admin/payments/stripe");
  await expect(page.getByText(p.notConnected)).toBeVisible();

  // The webhook address copies with one press.
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: withName(p.copy) }).click();
  await expect(page.getByRole("status").filter({ hasText: p.copied })).toBeVisible();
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
  await expect(page.getByText(p.connected, { exact: true })).toBeVisible();
  await expect(page.getByText(p.keySaved, { exact: false }).first()).toBeVisible();
  await expect(page.getByText(p.keyNotSaved, { exact: false })).toHaveCount(0);
  expect(await page.content()).not.toContain("SAMPLEonly");
  await expectAccessible(page);
  await shot(page, "payment-settings-connected", info.project.name, "light");

  // A blank field keeps the saved key.
  await page.getByRole("button", { name: withName(p.save) }).click();
  await expect(page.getByRole("status").filter({ hasText: withName(p.saved) })).toBeVisible();
  await page.reload();
  await expect(page.getByText(p.connected, { exact: true })).toBeVisible();

  // The list says Stripe is connected and Square isn't.
  await page.getByRole("link", { name: p.backToList }).click();
  // A connected processor's link says its settings can be changed.
  await expect(page.getByRole("listitem").filter({ hasText: p.change.replace("{provider}", stripe.name) })).toContainText(p.connected);
  await expect(page.getByRole("listitem").filter({ hasText: p.setUp.replace("{provider}", square.name) })).toContainText(p.notConnected);
  await expect(page).toHaveTitle(new RegExp(`^${p.title}`));

  // PayPal: a key in the wrong format or no choice of account saves nothing and names each field.
  await page.goto("/admin/payments/paypal");
  const pf = p.providers.paypal.fields;
  const savePayPal = page.getByRole("button", { name: p.save.replaceAll("{provider}", p.providers.paypal.name) });
  await page.getByLabel(pf.clientId.label, { exact: true }).fill("short");
  await savePayPal.click();
  await expect(page.getByRole("alert").filter({ hasText: p.invalid })).toBeVisible();
  await expect(page.getByText(pf.clientId.error)).toBeVisible();
  await expect(page.getByText(pf.environment.error)).toBeVisible();
  await expectAccessible(page);
  await shot(page, "payment-settings-paypal-invalid", info.project.name, "light");

  // Valid keys and the sandbox save; the choice of account stays visible, the secrets don't.
  await page.getByLabel(pf.clientId.label, { exact: true }).fill("SAMPLE-client-id-N0CALL");
  await page.getByLabel(pf.clientSecret.label, { exact: true }).fill("SAMPLE-client-secret-N0CALL");
  await page.getByLabel(pf.webhookId.label, { exact: true }).fill("1SAMPLE0WEBHOOK0ID");
  await page.getByRole("button", { name: new RegExp(pf.environment.label) }).click();
  await page.getByRole("option", { name: pf.environment.choices.sandbox }).click();
  await savePayPal.click();
  await expect(page.getByRole("status").filter({ hasText: p.saved.replaceAll("{provider}", p.providers.paypal.name) })).toBeVisible();
  await page.reload();
  await expect(page.getByText(p.connected, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: new RegExp(pf.environment.label) })).toContainText(pf.environment.choices.sandbox);
  expect(await page.content()).not.toContain("SAMPLE-client-secret");
  await expectAccessible(page);

  // Square: its choice of account is a list too, and saving it with valid keys connects Square.
  await page.goto("/admin/payments/square");
  const sf = square.fields;
  await page.getByLabel(sf.accessToken.label, { exact: true }).fill("EAAAsample-access-token-N0CALL-0000000001");
  await page.getByLabel(sf.locationId.label, { exact: true }).fill("LSAMPLE0LOCATION");
  await page.getByLabel(sf.webhookSignatureKey.label, { exact: true }).fill("SAMPLE-signature-key-N0CALL");
  await page.getByRole("button", { name: new RegExp(sf.environment.label) }).click();
  await page.getByRole("option", { name: sf.environment.choices.sandbox }).click();
  await page.getByRole("button", { name: p.save.replaceAll("{provider}", square.name) }).click();
  await expect(page.getByRole("status").filter({ hasText: p.saved.replaceAll("{provider}", square.name) })).toBeVisible();
  await page.reload();
  await expect(page.getByText(p.connected, { exact: true })).toBeVisible();
  expect(await page.content()).not.toContain("EAAAsample");
  await setSetting(clubId, "payments.credentials", {});
});
