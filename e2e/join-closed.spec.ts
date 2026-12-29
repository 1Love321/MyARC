import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { seedClub, setMembershipModule } from "./support/seed.ts";

// Switches the membership module off for the whole club, so it runs in the last projects, one at a
// time, with the branding tests (playwright.config.ts).
test.describe.configure({ mode: "serial" });
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const j = messages.join;
let clubId: string;

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
  await setMembershipModule(clubId, false);
});
test.afterAll(async () => {
  await setMembershipModule(clubId, true);
});

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`join page while closed, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("says the club isn't taking applications online, with no form", async ({ page }, info) => {
      await page.goto("/join");
      await expect(page.getByRole("heading", { level: 1, name: j.title })).toBeVisible();
      await expect(page.getByRole("status").getByText(j.closed)).toBeVisible();
      await expect(page.getByRole("button", { name: j.continue })).toHaveCount(0);
      const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
      expect(results.violations).toEqual([]);
      await page.screenshot({ path: `screenshots/join-closed-${info.project.name.replace("-branding", "")}-${colorScheme}.png`, fullPage: true });
    });
  });
}
