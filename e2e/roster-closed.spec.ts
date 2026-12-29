import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { setSetting } from "../src/lib/settings/index.ts";
import { addMember, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// Changes club-wide roster visibility, so it runs with the branding tests, one project at a time.
const r = messages.roster;
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
let clubId: string;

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
  expect((await new AxeBuilder({ page }).withTags(wcagTags).analyze()).violations).toEqual([]);
  await signIn(page, await addMember(clubId, "member", "Closed Roster Member"));
  await page.goto("/roster");
  await expect(page.getByText(r.nothingShared)).toBeVisible();
  await expect(page.getByRole("table")).toHaveCount(0);
  expect((await new AxeBuilder({ page }).withTags(wcagTags).analyze()).violations).toEqual([]);
});
