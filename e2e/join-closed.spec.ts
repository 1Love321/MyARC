import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { addMembershipType, seedClub, setMembershipModule } from "./support/seed.ts";

// Switches the membership module off for the whole club, so it runs in the last projects, one at a
// time, with the branding tests (playwright.config.ts).
test.describe.configure({ mode: "serial" });
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const j = messages.join;
let clubId: string;

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
  await setMembershipModule(clubId, true);
});
test.afterAll(async () => {
  await setMembershipModule(clubId, true);
});

test("a form sent after the club stops taking applications says so, with a way to load the page again", async ({ page }, info) => {
  const typeName = `Closing ${info.project.name} ${Date.now()}`;
  await addMembershipType(clubId, { name: typeName });
  await page.context().setExtraHTTPHeaders({ "x-forwarded-for": `198.51.100.${info.project.name.startsWith("phone") ? 111 : 110}` });
  await page.goto("/join");
  await page.waitForLoadState("networkidle");
  await page.locator(".ma-radio", { hasText: typeName }).click();
  await page.getByRole("button", { name: j.continue }).click();
  await page.getByRole("textbox", { name: j.name, exact: true }).fill("Sam Sample");
  await page.getByRole("textbox", { name: j.email }).fill("closing@example.org");
  await page.getByRole("button", { name: j.continue }).click();
  await page.waitForTimeout(3000);
  await setMembershipModule(clubId, false);
  await page.getByRole("button", { name: j.send }).click();
  await expect(page.getByRole("alert").getByText(j.failed.closed)).toBeVisible();
  await expect(page.getByRole("button", { name: j.send })).toHaveCount(0);
  await page.getByRole("link", { name: j.reload }).click();
  await expect(page.getByRole("status").getByText(j.closed)).toBeVisible();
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
