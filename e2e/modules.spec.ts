import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { addMember, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// WCAG 2.2 AA is the floor (ADR 0013).
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const a = messages.admin;
const d = messages.dashboard;

let clubId: string;

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
});

async function expectAccessible(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
  const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
  expect(results.violations).toEqual([]);
}

// Saves the form and waits for the server action's answer, not for a message an earlier save left showing.
async function save(page: Page) {
  const answered = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname === "/admin");
  await page.getByRole("button", { name: a.save }).click();
  await answered;
}

const shot = (page: Page, screen: string, project: string, theme: string) =>
  page.screenshot({ path: `screenshots/${screen}-${project}-${theme}.png`, fullPage: true });

test("sends a signed-out visitor to the sign-in page", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/sign-in$/);
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/sign-in$/);
});

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`dashboard and admin, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("an administrator sees the dashboard's empty state and the module switches", async ({ page }, info) => {
      await signIn(page, await addMember(clubId, "administrator"));
      await expect(page.getByRole("heading", { level: 1, name: d.title })).toBeVisible();
      await expect(page.getByRole("heading", { level: 2, name: d.emptyTitle })).toBeVisible();
      await expect(page.getByRole("link", { name: d.chooseModules })).toHaveAttribute("href", "/admin");
      await expectAccessible(page);
      await shot(page, "dashboard", info.project.name, colorScheme);

      await page.goto("/admin");
      await expect(page.getByRole("heading", { level: 1, name: a.title })).toBeVisible();
      // The section heading takes the design system's title-2 style (1.5rem, 2rem line height, weight 600).
      const section = page.getByRole("heading", { level: 2, name: a.modulesTitle });
      await expect(section).toHaveCSS("font-size", "24px");
      await expect(section).toHaveCSS("line-height", "32px");
      await expect(section).toHaveCSS("font-weight", "600");
      const switches = page.getByRole("group", { name: a.modulesLegend });
      for (const name of Object.values(a.modules)) await expect(switches.getByRole("checkbox", { name })).toBeVisible();
      await expect(page.getByRole("button", { name: a.save })).toBeVisible();
      await expectAccessible(page);
      await shot(page, "admin-modules", info.project.name, colorScheme);

      // The success and error states, as the page shows them after a save.
      await page.goto("/admin?saved=1");
      await expect(page.getByRole("status").filter({ hasText: a.saved })).toBeVisible();
      await expectAccessible(page);
      await shot(page, "admin-modules-saved", info.project.name, colorScheme);
      await expect(page.getByRole("status").filter({ hasText: a.saved }).locator("..")).toBeFocused();
      await expect(page).toHaveURL(/\/admin$/);
      await page.goto("/admin?error=forbidden");
      await expect(page.getByRole("alert").filter({ hasText: a.forbidden })).toBeVisible();
      await page.goto("/admin?error=1");
      await expect(page.getByRole("alert").filter({ hasText: a.errorFix })).toBeVisible();
      await expectAccessible(page);
      await shot(page, "admin-modules-error", info.project.name, colorScheme);
    });

    test("a member gets no admin menu item and no admin page", async ({ page }) => {
      await signIn(page, await addMember(clubId, "member"));
      await expect(page.getByRole("link", { name: messages.nav.dashboard, includeHidden: true }).first()).toBeAttached();
      await expect(page.getByRole("link", { name: messages.nav.admin, includeHidden: true })).toHaveCount(0);
      await expect(page.getByRole("link", { name: d.chooseModules })).toHaveCount(0);
      const response = await page.goto("/admin");
      expect(response?.status()).toBe(404);
      await expectAccessible(page);
    });

    test("a treasurer sees the switches read-only", async ({ page }, info) => {
      await signIn(page, await addMember(clubId, "treasurer"));
      await page.goto("/admin");
      await expect(page.getByText(a.readOnly)).toBeVisible();
      await expect(page.getByRole("checkbox")).toHaveCount(0);
      await expect(page.getByRole("button", { name: a.save })).toHaveCount(0);
      await expectAccessible(page);
      await shot(page, "admin-modules-read-only", info.project.name, colorScheme);
    });
  });
}

test("switching a module off and on saves, says so and is shown after reload", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Changes club data; one project is enough.");
  await signIn(page, await addMember(clubId, "administrator"));
  await page.goto("/admin");
  const directory = page.getByRole("checkbox", { name: a.modules.directory });
  await expect(directory).toBeChecked();
  await directory.click({ force: true });
  await save(page);
  await expect(page.getByRole("status").filter({ hasText: a.saved })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: a.modules.directory })).not.toBeChecked();
  await expectAccessible(page);

  await page.getByRole("checkbox", { name: a.modules.directory }).click({ force: true });
  await expect(page.getByRole("checkbox", { name: a.modules.directory })).toBeChecked();
  await save(page);
  await page.reload();
  await expect(page.getByRole("checkbox", { name: a.modules.directory })).toBeChecked();
});
