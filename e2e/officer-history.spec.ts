import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { addMember, seedClub, seedOfficerHistory } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// WCAG 2.2 AA is the floor (ADR 0013).
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const h = messages.officerHistory;

let clubId: string;

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
  await seedOfficerHistory(clubId);
});

async function expectAccessible(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));
  const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
  expect(results.violations).toEqual([]);
}

test("sends a signed-out visitor to the sign-in page", async ({ page }) => {
  await page.goto("/officers/history");
  await expect(page).toHaveURL(/\/sign-in$/);
});

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`${colorScheme} theme`, () => {
  test.use({ colorScheme });
  test("a member sees every holder of each position with dates", async ({ page }, info) => {
    await signIn(page, await addMember(clubId, "member"));
    await expect(page.getByRole("link", { name: messages.nav.officerHistory, includeHidden: true }).first()).toHaveAttribute(
      "href",
      "/officers/history",
    );
    await page.goto("/officers/history");
    await expect(page.getByRole("heading", { level: 1, name: h.title })).toBeVisible();

    const president = page.getByRole("region", { name: "Sample President" });
    const rows = president.getByRole("row");
    await expect(rows.nth(0)).toHaveText([h.holder, h.start, h.end].join(""));
    await expect(rows.nth(1)).toHaveText(`Sam ExampleJanuary 1, 2025${h.current}`);
    await expect(rows.nth(2)).toHaveText("Alex SampleJanuary 1, 2023January 1, 2025");
    await expect(rows).toHaveCount(3);
    const treasurer = page.getByRole("region", { name: "Sample Treasurer" });
    await expect(treasurer.getByRole("row").nth(1)).toHaveText(`Jordan SampleMarch 15, 2024${h.current}`);

    await expectAccessible(page);
    await page.screenshot({ path: `screenshots/officer-history-${info.project.name}-${colorScheme}.png`, fullPage: true });
  });
  });
}

// The page itself never scrolls sideways at 320px; a table scrolls inside its region.
test("works at 320px wide", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "A narrow screen; one project is enough.");
  await page.setViewportSize({ width: 320, height: 640 });
  await signIn(page, await addMember(clubId, "member"));
  await page.goto("/officers/history");
  await expect(page.getByRole("region", { name: "Sample President" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await expectAccessible(page);
  await page.screenshot({ path: "screenshots/officer-history-320-light.png", fullPage: true });
});
