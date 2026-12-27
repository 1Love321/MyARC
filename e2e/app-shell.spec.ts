import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };

const m = messages.components;
const s = messages.shell;
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function expectNoViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
  expect(results.violations).toEqual([]);
}

async function pageOverflow(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

const widths = [{ name: "320px", width: 320, height: 640 }, null] as const;

for (const colorScheme of ["light", "dark"] as const) {
  for (const size of widths) {
    test.describe(`app shell, ${colorScheme} theme${size ? `, ${size.name}` : ""}`, () => {
      test.use({ colorScheme, ...(size ? { viewport: { width: size.width, height: size.height } } : {}) });

      test("has landmarks in order, a working skip link and no accessibility violations", async ({ page }) => {
        await page.goto("/components/shell");
        const order = await page.evaluate(() =>
          [...document.querySelectorAll("header, nav, main, footer")].filter((el) => el.checkVisibility()).map((el) => el.tagName),
        );
        const wide = (page.viewportSize()?.width ?? 0) >= 1024;
        expect(order).toEqual(wide ? ["HEADER", "NAV", "MAIN", "FOOTER"] : ["HEADER", "MAIN", "FOOTER"]);
        if (wide) await expect(page.getByRole("button", { name: s.openMenu })).toBeHidden();

        const project = `${test.info().project.name}${size ? `-${size.name}` : ""}`;
        await page.screenshot({ path: `screenshots/app-shell-${project}-${colorScheme}.png`, fullPage: true });

        await page.keyboard.press("Tab");
        const skip = page.getByRole("link", { name: s.skip });
        await expect(skip).toBeFocused();
        await expect(skip).toBeVisible();
        await page.keyboard.press("Enter");
        await expect(page.getByRole("main")).toBeFocused();

        await expect(page.getByRole("link", { name: m.navMembers, exact: true, includeHidden: true })).toHaveAttribute("aria-current", "page");
        await expect(page.locator('[aria-current="page"]:visible')).toHaveCount(wide ? 1 : 0);
        expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
        await expectNoViolations(page);
      });

      test("opens the drawer on narrow screens and closes it three ways", async ({ page }) => {
        test.skip((page.viewportSize()?.width ?? 0) >= 1024, "The sidebar is always shown at 64em and wider.");
        await page.goto("/components/shell");
        const menu = page.getByRole("button", { name: s.openMenu });
        const dialog = page.getByRole("dialog", { name: s.menu });

        await menu.click();
        await expect(dialog).toBeVisible();
        await expect(dialog.getByRole("link", { name: m.navMembers, exact: true })).toHaveAttribute("aria-current", "page");
        await expectNoViolations(page);
        const project = `${test.info().project.name}${size ? `-${size.name}` : ""}`;
        await page.screenshot({ path: `screenshots/app-shell-drawer-${project}-${colorScheme}.png` });
        await page.keyboard.press("Escape");
        await expect(dialog).toBeHidden();
        await expect(menu).toBeFocused();

        await menu.click();
        await dialog.getByRole("button", { name: s.closeMenu }).click();
        await expect(dialog).toBeHidden();
        await expect(menu).toBeFocused();

        await menu.click();
        const viewport = page.viewportSize()!;
        await page.mouse.click(viewport.width - 8, viewport.height / 2);
        await expect(dialog).toBeHidden();
        await expect(menu).toBeFocused();

        // Following a link in the drawer closes it.
        await menu.click();
        await dialog.getByRole("link", { name: m.navMembers, exact: true }).click();
        await expect(dialog).toBeHidden();
      });
    });
  }
}

test("has no page-level horizontal scroll at 200% zoom", async ({ page }) => {
  // A 1280 × 720 window at 200% zoom lays out as 640 × 360 CSS pixels.
  await page.setViewportSize({ width: 640, height: 360 });
  await page.goto("/components/shell");
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  await page.getByRole("button", { name: s.openMenu }).click();
  await expect(page.getByRole("dialog", { name: s.menu })).toBeVisible();
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
});
