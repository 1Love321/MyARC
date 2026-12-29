import { randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { person, withClub } from "../src/db/index.ts";
import { createMembershipTerm, createMembershipType, updateMemberRecord } from "../src/lib/membership/index.ts";
import { getSetting, setSetting } from "../src/lib/settings/index.ts";
import { addMember, revokeMemberRole, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// These change club-wide roster visibility, so they run with the branding tests, one project at a time, in order.
test.describe.configure({ mode: "serial" });

const r = messages.roster;
const v = messages.rosterVisibility;
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
let clubId: string;
// Each run's sample call sign: N0 then four letters.
const sampleCall = `N0${randomBytes(2).toString("hex").replace(/\d/g, (d) => "ABCDEFGHIJ"[Number(d)]!).toUpperCase()}`;

/** Picks a level for a field in its select. */
async function choose(page: Page, field: string, level: string) {
  await page.getByRole("button", { name: new RegExp(field) }).click();
  await page.getByRole("option", { name: level }).click();
}

async function expectAccessible(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
  expect((await new AxeBuilder({ page }).withTags(wcagTags).analyze()).violations).toEqual([]);
}

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
  // A member with a call sign, so a public call sign has a value to show.
  await withClub(clubId, async (tx) => {
    const [added] = await tx.insert(person).values({ clubId, name: `Visible Roster ${sampleCall}` }).returning({ id: person.id });
    await updateMemberRecord(tx, "system", added!.id, { callSign: sampleCall });
    const typeId = await createMembershipType(tx, "system", {
      name: `Visibility type ${sampleCall}`,
      priceCents: 1000,
      termMonths: 12,
      renewalModel: "calendar_year",
      proration: "none",
      votes: true,
      eligibilityNotes: "",
      householdAllowed: false,
    });
    await createMembershipTerm(tx, "system", { personId: added!.id, membershipTypeId: typeId, joinDate: "2026-03-01", status: "active" });
  });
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
  await choose(page, r.fields.name, v.levels.public);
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
      await expect(page.getByRole("button", { name: new RegExp(r.fields.callSign) })).toContainText(v.levels.board);
      // Members can hide email, phone and address, and the screen says so on those three only.
      await expect(page.getByText(v.hideableHelp)).toHaveCount(3);
      await expectAccessible(page);
      await page.screenshot({ path: `screenshots/roster-visibility-${info.project.name}-${colorScheme}.png`, fullPage: true });
      await choose(page, r.fields.callSign, v.levels.public);
      await page.getByRole("button", { name: v.save }).click();
      await expect(page.getByText(v.saved)).toBeVisible();
      await expect(page.getByText(v.savedPublic.replace("{fields}", r.fields.callSign))).toBeVisible();
      await expect(page.getByRole("button", { name: new RegExp(r.fields.callSign) })).toContainText(v.levels.public);
      expect((await getSetting(clubId, "roster.visibility")).callSign).toBe("public");
      await expectAccessible(page);

      const visitor = await browser.newPage();
      await visitor.goto("/roster");
      // The table on a desktop, the cards on a phone: only one of them is shown.
      await expect(visitor.getByText(sampleCall).locator("visible=true").first()).toBeVisible();
      await visitor.close();

      // Back to nothing shared for the next run of this test.
      await choose(page, r.fields.callSign, v.levels.board);
      await expect(page.getByRole("button", { name: new RegExp(r.fields.callSign) })).toContainText(v.levels.board);
      await page.getByRole("button", { name: v.save }).click();
      await expect(page.getByText(v.savedNothingPublic)).toBeVisible();
    });
  });
}

test("with the directory module off, the privacy page answers not found", async ({ page }) => {
  const before = await getSetting(clubId, "club.modules");
  await signIn(page, await addMember(clubId, "member", "Roster Privacy Module Off"));
  await setSetting(clubId, "club.modules", { ...before, directory: false });
  try {
    expect((await page.goto("/account/roster"))?.status()).toBe(404);
  } finally {
    await setSetting(clubId, "club.modules", before);
  }
});
