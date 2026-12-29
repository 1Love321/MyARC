import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { getSetting, setSetting } from "../src/lib/settings/index.ts";
import { addMember, revokeMemberRole, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// These change club-wide roster visibility, so they run with the branding tests, one project at a time, in order.
test.describe.configure({ mode: "serial" });

const r = messages.roster;
const v = messages.rosterVisibility;
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
let clubId: string;

async function expectAccessible(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
  expect((await new AxeBuilder({ page }).withTags(wcagTags).analyze()).violations).toEqual([]);
}

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
  const board = "board" as const;
  await setSetting(clubId, "roster.visibility", { name: board, callSign: board, licenseClass: board, membershipType: board, email: board, phone: board, address: board });
});

test("with nothing shared, the public and a member are told so, with no table", async ({ page }) => {
  await page.goto("/roster");
  await expect(page.getByText(r.notShared)).toBeVisible();
  await expect(page.getByRole("link", { name: r.signIn })).toBeVisible();
  await expect(page.getByRole("table")).toHaveCount(0);
  await expectAccessible(page);
  await signIn(page, await addMember(clubId, "member", "Closed Roster Member"));
  await page.goto("/roster");
  await expect(page.getByText(r.nothingShared)).toBeVisible();
  await expect(page.getByRole("table")).toHaveCount(0);
  await expectAccessible(page);
});

test("someone without membership.manage gets not found on the visibility screen", async ({ page }) => {
  await signIn(page, await addMember(clubId, "member", "Roster Visibility Member"));
  const response = await page.goto("/admin/roster");
  expect(response?.status()).toBe(404);
});

test("a save after membership.manage is taken away changes nothing and says so", async ({ page }) => {
  const email = await addMember(clubId, "membershipManager", "Roster Visibility Revoked");
  await signIn(page, email);
  await page.goto("/admin/roster");
  await page.getByRole("radiogroup", { name: r.fields.name }).getByText(v.levels.public, { exact: true }).click();
  await revokeMemberRole(clubId, email, "membershipManager");
  await page.getByRole("button", { name: v.save }).click();
  await expect(page.getByText(v.forbidden)).toBeVisible();
  expect((await getSetting(clubId, "roster.visibility")).name).toBe("board");
});

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`roster visibility, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("the membership manager makes the call sign public, and a signed-out visitor sees it", async ({ page, browser }, info) => {
      await signIn(page, await addMember(clubId, "membershipManager", `Roster Visibility Manager ${colorScheme}`));
      await page.goto("/admin/roster");
      await expect(page.getByRole("heading", { level: 1, name: v.title })).toBeVisible();
      const callSign = page.getByRole("radiogroup", { name: r.fields.callSign });
      await expect(callSign.getByRole("radio", { name: new RegExp(v.levels.board) })).toBeChecked();
      await expectAccessible(page);
      await page.screenshot({ path: `screenshots/roster-visibility-${info.project.name}-${colorScheme}.png`, fullPage: true });
      await callSign.getByText(v.levels.public, { exact: true }).click();
      await page.getByRole("button", { name: v.save }).click();
      await expect(page.getByRole("alert").or(page.getByRole("status")).filter({ hasText: v.saved })).toBeVisible();
      await expect(page.getByRole("radiogroup", { name: r.fields.callSign }).getByRole("radio", { name: new RegExp(v.levels.public) })).toBeChecked();
      await expectAccessible(page);

      const visitor = await browser.newPage();
      await visitor.goto("/roster");
      await expect(visitor.getByText(r.publicIntro)).toBeVisible();
      await expect(visitor.getByText(r.notShared)).toHaveCount(0);
      await visitor.close();

      // Back to nothing shared for the next run of this test.
      await page.getByRole("radiogroup", { name: r.fields.callSign }).getByText(v.levels.board, { exact: true }).click();
      await page.getByRole("button", { name: v.save }).click();
      await expect(page.getByRole("alert").or(page.getByRole("status")).filter({ hasText: v.saved })).toBeVisible();
    });
  });
}
