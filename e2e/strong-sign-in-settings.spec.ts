import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { addMember, ensurePosition, givePosition, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// Who needs strong sign-in (P0-07, docs/specs/strong-sign-in-settings.md).
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const s = messages.strongSignInSettings;

let clubId: string;

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
});

async function expectAccessible(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
  const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
  expect(results.violations).toEqual([]);
}

const shot = (page: Page, screen: string, project: string, theme: string) =>
  page.screenshot({ path: `screenshots/${screen}-${project}-${theme}.png`, fullPage: true });

const heading = (page: Page) => page.getByRole("heading", { level: 1, name: s.title });

// The page shows a save's result from its address, so these runs show every state without changing the
// setting, which other test files running at the same time depend on.
for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`strong sign-in settings, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("an administrator sees the club's roles and positions, the saved result and a refusal", async ({ page }, info) => {
      await ensurePosition(clubId, "Treasurer");
      await signIn(page, await addMember(clubId, "administrator"));
      await page.getByRole("link", { name: messages.nav.strongSignIn, includeHidden: true }).first().waitFor({ state: "attached" });
      await page.goto("/admin/strong-sign-in");
      await expect(heading(page)).toBeVisible();
      // Administrator is always on: a line, not a checkbox.
      await expect(page.getByText(`${messages.roles.administrator} (${s.administratorAlways})`)).toBeVisible();
      await expect(page.getByRole("checkbox", { name: messages.roles.administrator, exact: true })).toHaveCount(0);
      const roles = page.getByRole("group", { name: s.rolesLegend });
      await expect(roles.getByRole("checkbox", { name: messages.roles.treasurer, exact: true })).toBeChecked();
      await expect(roles.getByRole("checkbox", { name: messages.roles.member, exact: true })).not.toBeChecked();
      const positions = page.getByRole("group", { name: s.positionsLegend });
      await expect(positions.getByRole("checkbox", { name: "Treasurer", exact: true })).toBeChecked();
      await expectAccessible(page);
      await shot(page, "strong-sign-in-settings", info.project.name, colorScheme);

      await page.goto("/admin/strong-sign-in?saved=1");
      await expect(page.getByRole("status").filter({ hasText: s.saved }).locator("..")).toBeFocused();
      await expect(page).toHaveURL(/\/admin\/strong-sign-in$/);
      await expectAccessible(page);
      await shot(page, "strong-sign-in-settings-saved", info.project.name, colorScheme);

      await page.goto("/admin/strong-sign-in?error=administrator");
      await expect(page.getByRole("alert").filter({ hasText: s.errors.administrator })).toBeVisible();
      await expectAccessible(page);
      await shot(page, "strong-sign-in-settings-refused", info.project.name, colorScheme);
    });
  });
}

test("someone without admin.settings gets no menu item and no page", async ({ page }) => {
  await signIn(page, await addMember(clubId, "treasurer"));
  await expect(page.getByRole("link", { name: messages.nav.strongSignIn, includeHidden: true })).toHaveCount(0);
  const response = await page.goto("/admin/strong-sign-in");
  expect(response?.status()).toBe(404);
});

test("an administrator checks a position with the keyboard alone, and its holder then needs strong sign-in", async ({ page, browser }, info) => {
  test.skip(info.project.name !== "desktop", "Changes a club setting other files read; one project is enough.");
  test.setTimeout(90_000); // Two sign-ins.
  // A position no other test uses, so the change touches nobody else's test.
  const name = "Net Control";
  const holder = await addMember(clubId, "member");
  await givePosition(clubId, await ensurePosition(clubId, name), holder);

  await signIn(page, await addMember(clubId, "administrator"));
  await page.goto("/admin/strong-sign-in");
  const box = page.getByRole("checkbox", { name, exact: true });
  const save = page.getByRole("button", { name: s.save });
  // A retry after a failed run starts from the position unchecked.
  if (await box.isChecked()) {
    await box.click({ force: true });
    await save.click();
    await expect(page.getByRole("status")).toBeVisible();
    await page.goto("/admin/strong-sign-in");
  }
  await expect(box).not.toBeChecked();
  // Tab from the first checkbox to this one, Space to check it, Tab on to the button and Enter to save.
  await page.getByRole("group", { name: s.rolesLegend }).getByRole("checkbox").first().focus();
  for (let i = 0; i < 100 && !(await box.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(box).toBeFocused();
  await page.keyboard.press("Space");
  await expect(box).toBeChecked();
  for (let i = 0; i < 100 && !(await save.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(save).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: s.saved })).toBeVisible();
  await expect(page.getByRole("checkbox", { name, exact: true })).toBeChecked();

  // The holder's next sign-in goes to sign-in security.
  const other = await browser.newContext();
  const holderPage = await other.newPage();
  await signIn(holderPage, holder, { strong: false });
  await expect(holderPage).toHaveURL(/\/account\/security$/);
  await expect(holderPage.getByText(messages.security.neededTitle)).toBeVisible();
  await other.close();

  // Unchecked again, it is out of the setting; saving the same choice twice writes nothing.
  // Each save starts from a fresh page, so the last result can't be mistaken for this one's.
  await page.goto("/admin/strong-sign-in");
  await page.getByRole("checkbox", { name, exact: true }).click({ force: true });
  await save.click();
  await expect(page.getByRole("status").filter({ hasText: s.saved })).toBeVisible();
  await page.goto("/admin/strong-sign-in");
  await expect(page.getByRole("checkbox", { name, exact: true })).not.toBeChecked();
  await save.click();
  await expect(page.getByRole("status").filter({ hasText: s.unchanged })).toBeVisible();
});
