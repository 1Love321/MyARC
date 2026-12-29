import { randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { addMember, addMembershipType, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// WCAG 2.2 AA is the floor (ADR 0013).
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const m = messages.membershipTypes;
const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, key: string) => values[key]!);

let clubId: string;
// The database outlives a run, so each run's sample types get their own names.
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

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`membership types, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("the membership manager sees every type with its price, term and status", async ({ page }, info) => {
      const tag = `${run} ${info.project.name} ${colorScheme}`;
      await addMembershipType(clubId, { name: `Full N0CALL ${tag}`, priceCents: 2400, termMonths: 12, renewalModel: "calendar_year" });
      await addMembershipType(clubId, { name: `Life N0CALL ${tag}`, priceCents: 0, termMonths: null });
      await addMembershipType(clubId, { name: `Old N0CALL ${tag}`, priceCents: 1500, termMonths: 6, renewalModel: "anniversary", retired: true });
      await addMembershipType(clubId, { name: `Club N0CALL ${tag}`, priceCents: 5000, termMonths: 24, renewalModel: "fiscal_year" });

      await signIn(page, await addMember(clubId, "membershipManager"));
      // The item is in the officers group of the menu.
      const officers = page.getByRole("list", { name: messages.nav.officers, includeHidden: true }).first();
      await officers.getByRole("link", { name: messages.nav.membershipTypes, includeHidden: true }).first().dispatchEvent("click");
      await expect(page.getByRole("heading", { level: 1, name: m.title })).toBeVisible();
      await expect(page.getByText(/^\d+ membership types, \d+ retired\./)).toBeVisible();
      await expect(page.getByRole("link", { name: m.add })).toHaveAttribute("href", "/admin/membership/types/new");

      const full = page.getByRole("row", { name: new RegExp(`^Full N0CALL ${tag}`) });
      await expect(full.getByRole("cell", { name: "$24.00" })).toBeVisible();
      await expect(full.getByRole("cell", { name: "Calendar year" })).toBeVisible();
      await expect(full.getByText(m.retired)).toHaveCount(0);
      await expect(full.getByRole("link", { name: fill(m.editLabel, { name: `Full N0CALL ${tag}` }) })).toBeVisible();

      const life = page.getByRole("row", { name: new RegExp(`^Life N0CALL ${tag}`) });
      await expect(life.getByRole("cell", { name: m.free })).toBeVisible();
      await expect(life.getByRole("cell", { name: m.neverExpires })).toBeVisible();

      const old = page.getByRole("row", { name: new RegExp(`^Old N0CALL ${tag}`) });
      await expect(old.getByRole("cell", { name: "6 months from joining" })).toBeVisible();
      await expect(old.getByText(m.retired)).toBeVisible();

      const club = page.getByRole("row", { name: new RegExp(`^Club N0CALL ${tag}`) });
      await expect(club.getByRole("cell", { name: "2 fiscal years" })).toBeVisible();

      // Ordered by name, retired types included.
      const names = (await page.getByRole("row").allTextContents()).filter((text) => text.includes(tag)).map((text) => text.slice(0, 4));
      expect(names).toEqual(["Club", "Full", "Life", "Old "]);
      await expect(old.getByRole("link")).toHaveCount(0);

      await expectAccessible(page);
      await shot(page, "membership-types", info.project.name, colorScheme);
    });
  });
}

test("someone without membership.manage gets no menu item and no page", async ({ page }) => {
  await signIn(page, await addMember(clubId, "treasurer"));
  await expect(page.getByRole("link", { name: messages.nav.dashboard, includeHidden: true }).first()).toBeAttached();
  await expect(page.getByRole("link", { name: messages.nav.membershipTypes, includeHidden: true })).toHaveCount(0);
  expect((await page.goto("/admin/membership/types"))?.status()).toBe(404);
});
