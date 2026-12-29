import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import feeGuidance from "../src/lib/payments/fee-guidance.json" with { type: "json" };
import { addMember, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// WCAG 2.2 AA is the floor (ADR 0013). No test calls a payment processor.
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const p = messages.paymentSettings;

let clubId: string;

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
});

async function expectAccessible(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));
  const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
  expect(results.violations).toEqual([]);
}

const shot = (page: Page, screen: string, project: string, theme: string) =>
  page.screenshot({ path: `screenshots/${screen}-${project}-${theme}.png`, fullPage: true });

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

    test("someone without finance.post gets no menu item and no page", async ({ page }) => {
      await signIn(page, await addMember(clubId));
      await expect(page.getByRole("link", { name: messages.nav.payments, includeHidden: true })).toHaveCount(0);
      const response = await page.goto("/admin/payments");
      expect(response?.status()).toBe(404);
    });
  });
}
