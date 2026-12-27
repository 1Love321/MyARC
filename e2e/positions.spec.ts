import { randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { addMember, ensurePosition, givePosition, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// WCAG 2.2 AA is the floor (ADR 0013).
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const p = messages.positions;

let clubId: string;
// The database outlives a run, so each run's sample people get their own names.
const run = randomBytes(2).toString("hex").toUpperCase();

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

// One position per project and theme, so the tests can run side by side.
const sampleNames: Record<string, string> = {
  "desktop-light": "Secretary",
  "desktop-dark": "Vice President",
  "phone-light": "Station Trustee",
  "phone-dark": "Net Manager",
};

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`positions screen, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("an administrator sees each position's holder and term start, or Vacant", async ({ page }, info) => {
      const name = sampleNames[`${info.project.name}-${colorScheme}`]!;
      const id = await ensurePosition(clubId, name);
      const holder = `Casey ${run} ${name}`;
      await givePosition(clubId, id, await addMember(clubId, undefined, holder));
      await ensurePosition(clubId, "Historian");

      await signIn(page, await addMember(clubId, "administrator"));
      await expect(page.getByRole("link", { name: messages.nav.positions, includeHidden: true })).toBeAttached();
      await page.goto("/admin/positions");
      await expect(page.getByRole("heading", { level: 1, name: p.title })).toBeVisible();
      await expect(page.getByText(/\d+ positions, \d+ vacant\./)).toBeVisible();
      for (const column of [p.position, p.holder, p.started]) await expect(page.getByRole("columnheader", { name: column, exact: true })).toBeVisible();
      const row = page.getByRole("row", { name: new RegExp(`^${name}`) });
      await expect(row.getByRole("cell", { name: holder })).toBeVisible();
      await expect(row.getByRole("cell", { name: /^[A-Z][a-z]+ \d{1,2}, \d{4}$/ })).toBeVisible();
      await expect(page.getByRole("row", { name: /^Historian/ }).getByRole("cell", { name: p.vacant })).toBeVisible();
      await expect(page.getByText(p.readOnly)).toHaveCount(0);
      await expectAccessible(page);
      await shot(page, "positions", info.project.name, colorScheme);
    });

    test("an officer without admin.positions sees the list read-only", async ({ page }) => {
      await signIn(page, await addMember(clubId, "treasurer"));
      await page.goto("/admin/positions");
      await expect(page.getByText(p.readOnly)).toBeVisible();
      await expectAccessible(page);
    });

    test("a member gets no positions menu item and no positions page", async ({ page }) => {
      await signIn(page, await addMember(clubId, "member"));
      await expect(page.getByRole("link", { name: messages.nav.dashboard, includeHidden: true }).first()).toBeAttached();
      await expect(page.getByRole("link", { name: messages.nav.positions, includeHidden: true })).toHaveCount(0);
      expect((await page.goto("/admin/positions"))?.status()).toBe(404);
    });
  });
}
