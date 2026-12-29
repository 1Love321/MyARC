import { randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { role, rolePermission, withClub } from "../src/db/index.ts";
import { addHouseholdMember, createHousehold, createHouseholdRule, createMembershipTerm, createMembershipType, updateMemberRecord } from "../src/lib/membership/index.ts";
import { addMember, personIdOf, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// WCAG 2.2 AA is the floor (ADR 0013).
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const m = messages.members;

let clubId: string;
// The database outlives a run, so each run's sample people and types get their own names.
const run = randomBytes(2).toString("hex").toUpperCase();

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
});

async function expectAccessible(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));
  const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
  expect(results.violations).toEqual([]);
}

const shot = (page: Page, screen: string, project: string, theme: string) =>
  page.screenshot({ path: `screenshots/${screen}-${project}-${theme}.png`, fullPage: true });

/** A member with a household membership: the primary member, a spouse and a term each. Returns the primary's person ID. */
async function seedHousehold(tag: string) {
  const primary = await personIdOf(clubId, await addMember(clubId, undefined, `Avery ${tag}`));
  const spouse = await personIdOf(clubId, await addMember(clubId, undefined, `Blake ${tag}`));
  await withClub(clubId, async (tx) => {
    const typeId = await createMembershipType(tx, "system", {
      name: `Family ${tag}`,
      priceCents: 3000,
      termMonths: 12,
      renewalModel: "calendar_year",
      proration: "none",
      votes: true,
      eligibilityNotes: "",
      householdAllowed: true,
    });
    const rule = await createHouseholdRule(tx, "system", typeId, { name: "Spouse or partner", maxMembers: 1, priceCents: 1000, votes: true });
    const householdId = await createHousehold(tx, "system", typeId, primary);
    await addHouseholdMember(tx, "system", householdId, spouse, rule);
    await createMembershipTerm(tx, "system", { personId: primary, membershipTypeId: typeId, joinDate: "2026-03-01", status: "active" });
    await createMembershipTerm(tx, "system", { personId: primary, membershipTypeId: typeId, joinDate: "2027-01-01" });
  });
  return primary;
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`member page, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("the membership manager sees the record, terms and household", async ({ page }, info) => {
      const tag = `${run} ${info.project.name} ${colorScheme}`;
      const primary = await seedHousehold(tag);
      // Each run gets its own call sign, unique in the club: N0 then four letters.
      const callSign = `N0${randomBytes(3).toString("hex").replace(/\d/g, (d) => "ABCDEFGHIJ"[Number(d)]!).toUpperCase().slice(0, 4)}`;
      await signIn(page, await addMember(clubId, "membershipManager"));
      await page.goto(`/membership/members/${primary}`);
      await expect(page.getByRole("heading", { level: 1, name: `Avery ${tag}` })).toBeVisible();
      await expect(page.getByRole("definition").filter({ hasText: m.noCallSign })).toBeVisible();
      await expect(page.getByRole("definition").filter({ hasText: m.never })).toBeVisible();
      // Newest first: next year's pending renewal, then this year's active term.
      const terms = page.getByRole("row", { name: new RegExp(`Family ${tag}`) });
      await expect(terms.nth(0)).toContainText(m.statuses.pending);
      await expect(terms.nth(0)).toContainText("Jan 1, 2027 to Dec 31, 2027");
      await expect(terms.nth(1)).toContainText(m.statuses.active);
      // Not an ARRL member, so no ARRL expiry is shown.
      await expect(page.getByRole("term").filter({ hasText: m.arrlExpiresOn })).toHaveCount(0);
      await expect(page.getByRole("row", { name: new RegExp(`Avery ${tag}`) })).toContainText(m.primary);
      await expect(page.getByRole("row", { name: new RegExp(`Blake ${tag}`) })).toContainText("Spouse or partner");
      await expectAccessible(page);
      await shot(page, "member", info.project.name, colorScheme);

      // With a record on file, the page shows it, the call sign also in the heading.
      await withClub(clubId, (tx) => updateMemberRecord(tx, "system", primary, { callSign, licenseClass: "E", licenseExpiresOn: "2034-05-01", arrlMember: true, arrlExpiresOn: "2027-12-31" }));
      await page.reload();
      await expect(page.getByRole("heading", { level: 1, name: `Avery ${tag} · ${callSign}` })).toBeVisible();
      for (const value of [m.classes.E, "May 1, 2034", m.yes, "Dec 31, 2027"]) await expect(page.getByRole("definition").filter({ hasText: value })).toBeVisible();
      await expectAccessible(page);
      await shot(page, "member-record", info.project.name, colorScheme);

    });
  });
}

test("someone with only membership.view sees the member page", async ({ page }) => {
  // A role with only membership.view; the default roles give it with membership.manage.
  await withClub(clubId, async (tx) => {
    const [created] = await tx.insert(role).values({ clubId, key: "membershipViewer" }).onConflictDoNothing().returning({ id: role.id });
    if (created) await tx.insert(rolePermission).values({ clubId, roleId: created.id, permission: "membership.view" });
  });
  const primary = await seedHousehold(`${run} read`);
  await signIn(page, await addMember(clubId, "membershipViewer"));
  await page.goto(`/membership/members/${primary}`);
  await expect(page.getByRole("heading", { level: 1, name: `Avery ${run} read` })).toBeVisible();
  await expectAccessible(page);
});

test("a member gets no member page, and a person not in the club is not found", async ({ page }) => {
  const primary = await seedHousehold(`${run} member`);
  await signIn(page, await addMember(clubId, "member"));
  expect((await page.goto(`/membership/members/${primary}`))?.status()).toBe(404);
  await signIn(page, await addMember(clubId, "membershipManager"));
  expect((await page.goto("/membership/members/00000000-0000-4000-8000-000000000000"))?.status()).toBe(404);
  expect((await page.goto("/membership/members/not-an-id"))?.status()).toBe(404);
});

test("a person with no terms, no household and a life ARRL membership shows the empty states and No expiry", async ({ page }) => {
  const lone = await personIdOf(clubId, await addMember(clubId, undefined, `Casey ${run} lone`));
  await withClub(clubId, (tx) => updateMemberRecord(tx, "system", lone, { arrlMember: true }));
  await signIn(page, await addMember(clubId, "membershipManager"));
  await page.goto(`/membership/members/${lone}`);
  await expect(page.getByRole("definition").filter({ hasText: m.noExpiry })).toBeVisible();
  await expect(page.getByText(m.noTerms)).toBeVisible();
  await expect(page.getByText(m.noHousehold)).toBeVisible();
  await expect(page).toHaveTitle(new RegExp(`Casey ${run} lone`));
  await expectAccessible(page);
});
