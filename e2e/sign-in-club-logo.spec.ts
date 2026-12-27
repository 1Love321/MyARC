import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { clearClubLogo, clubNameOf, seedClub, setClubLogo } from "./support/seed.ts";

// Runs in its own projects after the other tests (playwright.config.ts), so they never see the logo.
// The tests set and remove the one club's logo, so they run one at a time.
test.describe.configure({ mode: "serial" });
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

test("shows the club's logo, with the club's name as its text, in both themes", async ({ page, baseURL }, info) => {
  const clubId = await seedClub(new URL(baseURL!).origin);
  const clubName = await clubNameOf(clubId);
  await setClubLogo(clubId);
  try {
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.goto("/sign-in");
      const image = page.getByRole("banner").getByRole("img", { name: clubName, exact: true });
      await expect(image).toBeVisible();
      await expect(image).toHaveAttribute("src", /^\/club-logo\?v=/);
      await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
      await expect(page.getByRole("banner").getByText(messages.signIn.logoAlt, { exact: true })).toHaveCount(0);
      const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
      expect(results.violations).toEqual([]);
      await page.screenshot({ path: `screenshots/sign-in-club-logo-${info.project.name.replace("-logo", "")}-${colorScheme}.png`, fullPage: true });
    }
  } finally {
    await clearClubLogo(clubId);
  }
});

test("serves the logo from the uploads volume, and nothing once it is removed", async ({ request, baseURL }) => {
  const clubId = await seedClub(new URL(baseURL!).origin);
  await setClubLogo(clubId);
  try {
    const response = await request.get("/club-logo");
    expect(response.status()).toBe(200);
    expect(response.headers()).toMatchObject({ "content-type": "image/png", "x-content-type-options": "nosniff", "cache-control": "no-cache" });
    expect((await response.body()).subarray(1, 4).toString()).toBe("PNG");
  } finally {
    await clearClubLogo(clubId);
  }
  expect((await request.get("/club-logo")).status()).toBe(404);
});
