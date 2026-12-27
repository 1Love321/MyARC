import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { clearClubLogo, clubNameOf, seedClub, setClubLogo } from "./support/seed.ts";

// Runs in its own projects after the other tests (playwright.config.ts), so they never see the logo.
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

test("shows the club's logo, with the club's name as its text, in both themes", async ({ page, baseURL }, info) => {
  const clubId = await seedClub(new URL(baseURL!).origin);
  const clubName = await clubNameOf(clubId);
  await setClubLogo(clubId);
  try {
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.goto("/sign-in");
      await expect(page.getByRole("banner").getByRole("img", { name: clubName, exact: true })).toBeVisible();
      await expect(page.getByRole("banner").getByText(messages.signIn.logoAlt, { exact: true })).toHaveCount(0);
      const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
      expect(results.violations).toEqual([]);
      await page.screenshot({ path: `screenshots/sign-in-club-logo-${info.project.name.replace("-logo", "")}-${colorScheme}.png`, fullPage: true });
    }
  } finally {
    await clearClubLogo(clubId);
  }
});
