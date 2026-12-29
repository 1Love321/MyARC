import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import pkg from "../package.json" with { type: "json" };
import { addMember, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// WCAG 2.2 AA is the floor (ADR 0013).
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const t = messages.about;

let clubId: string;

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
});

async function expectAccessible(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
  const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
  expect(results.violations).toEqual([]);
}

test("sends a signed-out visitor to the sign-in page", async ({ page }) => {
  await page.goto("/admin/about");
  await expect(page).toHaveURL(/\/sign-in$/);
});

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`about page, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("an administrator finds the version and release notes from the menu", async ({ page }, info) => {
      await signIn(page, await addMember(clubId, "administrator"));
      const officers = page.getByRole("list", { name: messages.nav.officers, includeHidden: true }).first();
      await expect(officers.getByRole("link", { name: messages.nav.about, includeHidden: true })).toHaveAttribute("href", "/admin/about");
      await page.goto("/admin/about");
      await expect(page.getByRole("heading", { level: 1, name: t.title })).toBeVisible();
      await expect(page.getByRole("definition")).toHaveText(pkg.version);
      await expect(page.getByRole("heading", { level: 2, name: t.unreleased })).toBeVisible();
      await expect(page.getByRole("heading", { level: 3, name: "Added" }).first()).toBeVisible();
      await expect(page.locator("li code").first()).toBeVisible();
      await expectAccessible(page);
      await page.screenshot({ path: `screenshots/about-${info.project.name}-${colorScheme}.png`, fullPage: true });
    });
  });
}

test("a treasurer, who has admin.access, finds the About page under Officers", async ({ page }) => {
  await signIn(page, await addMember(clubId, "treasurer"));
  const officers = page.getByRole("list", { name: messages.nav.officers, includeHidden: true }).first();
  await expect(officers.getByRole("link", { name: messages.nav.about, includeHidden: true })).toHaveAttribute("href", "/admin/about");
  await page.goto("/admin/about");
  await expect(page.getByRole("heading", { level: 1, name: t.title })).toBeVisible();
});

test("a member gets no About menu item and no About page", async ({ page }) => {
  await signIn(page, await addMember(clubId, "member"));
  await expect(page.getByRole("link", { name: messages.nav.dashboard, includeHidden: true }).first()).toBeAttached();
  await expect(page.getByRole("link", { name: messages.nav.about, includeHidden: true })).toHaveCount(0);
  const response = await page.goto("/admin/about");
  expect(response?.status()).toBe(404);
});
