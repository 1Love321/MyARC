import { randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { eq } from "drizzle-orm";
import { membershipType, person, withClub } from "../src/db/index.ts";
import { createMembershipTerm, createMembershipType, setRosterPreference, updateMemberRecord } from "../src/lib/membership/index.ts";
import { setSetting } from "../src/lib/settings/index.ts";
import { addMember, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// WCAG 2.2 AA is the floor (ADR 0013).
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const r = messages.roster;

// One visibility for the whole file, so the phone and desktop projects can run it side by side.
// Every viewer against every setting is in src/lib/membership/roster.test.ts; this proves the page.
const visibility = {
  name: "public",
  callSign: "public",
  licenseClass: "members",
  membershipType: "members",
  email: "members",
  phone: "board",
  address: "board",
} as const;

let clubId: string;
// The database outlives a run, so each run's sample members get their own values.
const run = randomBytes(2).toString("hex").toUpperCase();
const letters = (hex: string) => hex.replace(/\d/g, (d) => "ABCDEFGHIJ"[Number(d)]!);

type Sample = { name: string; callSign: string; email: string; phone: string; address: string };
const sample = (first: string, project: string, batch: string): Sample => {
  const tag = `${run}${batch}${project === "phone" ? "P" : "D"}`;
  return {
    name: `${first} Roster ${tag}`,
    callSign: `N0${letters(randomBytes(2).toString("hex")).toUpperCase()}`,
    email: `${first.toLowerCase()}-${tag.toLowerCase()}@example.org`,
    phone: `555-0100 x${tag}`,
    address: `${tag} Sample Street\nPhoenix AZ`,
  };
};

async function seedMember(details: Sample, typeId: string, hide: boolean) {
  await withClub(clubId, async (tx) => {
    const { callSign, ...row } = details;
    const [added] = await tx.insert(person).values({ clubId, ...row }).returning({ id: person.id });
    await updateMemberRecord(tx, "system", added!.id, { callSign, licenseClass: "E" });
    await createMembershipTerm(tx, "system", { personId: added!.id, membershipTypeId: typeId, joinDate: "2026-03-01", status: "active" });
    if (hide) await setRosterPreference(tx, "system", added!.id, { hideEmail: true, hidePhone: true, hideAddress: true });
  });
}

async function expectAccessible(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
  const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
  expect(results.violations).toEqual([]);
}

const shot = (page: Page, screen: string, project: string, theme: string) =>
  page.screenshot({ path: `screenshots/${screen}-${project}-${theme}.png`, fullPage: true });

/** The roster's HTML as the server sent it, including the data for the browser's components. */
async function rosterHtml(page: Page): Promise<string> {
  const response = await page.goto("/roster");
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1, name: r.title })).toBeVisible();
  return response!.text();
}

let rowan: Sample;
let sky: Sample;
let typeName: string;

test.beforeAll(async ({ baseURL }, info) => {
  clubId = await seedClub(new URL(baseURL!).origin);
  await setSetting(clubId, "roster.visibility", visibility);
  // A worker can run this hook more than once in a run, so each time gets its own names.
  const batch = letters(randomBytes(1).toString("hex")).toUpperCase();
  typeName = `Roster type ${run}${batch} ${info.project.name}`;
  const typeId = await withClub(clubId, (tx) =>
    createMembershipType(tx, "system", {
      name: typeName,
      priceCents: 2500,
      termMonths: 12,
      renewalModel: "calendar_year",
      proration: "none",
      votes: true,
      eligibilityNotes: "",
      householdAllowed: false,
    }),
  );
  rowan = sample("Rowan", info.project.name, batch);
  sky = sample("Sky", info.project.name, batch);
  await seedMember(rowan, typeId, false);
  // Sky hides email, phone and address from other members.
  await seedMember(sky, typeId, true);
});

const everyValue = () => [rowan.email, sky.email, rowan.phone, sky.phone, rowan.address.split("\n")[0]!, sky.address.split("\n")[0]!, typeName];
const desktop = (info: TestInfo) => info.project.name === "desktop";

/** The roster's field labels as shown: the table's column headers on a desktop, the first card's heading field and labels on a phone. */
async function expectFields(page: Page, info: TestInfo, fields: (keyof typeof r.fields)[]) {
  const names = fields.map((field) => r.fields[field]);
  if (desktop(info)) await expect(page.getByRole("columnheader")).toHaveText(names);
  else await expect(page.getByRole("article").first().getByRole("term")).toHaveText(names.slice(1));
}

/** The visible text of the page's main region: the messages file reaches the browser whole, so labels can't be checked in the HTML. */
const mainText = (page: Page) => page.locator("main").innerText();

test("signed out, the roster shows only public fields, and nothing else reaches the browser", async ({ page }, info) => {
  const html = await rosterHtml(page);
  for (const shown of [rowan.name, rowan.callSign, sky.name, sky.callSign]) expect(html).toContain(shown);
  for (const hidden of everyValue()) expect(html, hidden).not.toContain(hidden);
  await expectFields(page, info, ["name", "callSign"]);
  expect(await mainText(page)).not.toContain(messages.members.classes.E);
  await expect(page.getByRole("link", { name: r.signIn })).toBeVisible();
  await expect(page.getByRole("link", { name: rowan.name })).toHaveCount(0);
  await expect(page.getByRole("navigation")).toHaveCount(0);
});

test("signed in without directory.view, the roster is the public one, with no Roster menu item", async ({ page }, info) => {
  await signIn(page, await addMember(clubId, undefined, `Guest Roster ${run}`));
  const html = await rosterHtml(page);
  expect(html).toContain(rowan.callSign);
  for (const hidden of everyValue()) expect(html, hidden).not.toContain(hidden);
  await expectFields(page, info, ["name", "callSign"]);
  expect(await mainText(page)).not.toContain(messages.members.classes.E);
  if (desktop(info)) await expect(page.getByRole("link", { name: messages.nav.roster, exact: true })).toHaveCount(0);
});

test("a member sees members-only fields, except what a member hides, and no board-only fields", async ({ page }, info) => {
  await signIn(page, await addMember(clubId, "member", `Member Roster ${run}`));
  const html = await rosterHtml(page);
  for (const shown of [rowan.name, rowan.email, typeName, sky.name]) expect(html).toContain(shown);
  for (const hidden of [sky.email, rowan.phone, sky.phone, rowan.address.split("\n")[0]!, sky.address.split("\n")[0]!]) expect(html, hidden).not.toContain(hidden);
  await expectFields(page, info, ["name", "callSign", "licenseClass", "membershipType", "email"]);
  const rowanEntry = desktop(info) ? page.getByRole("row", { name: new RegExp(rowan.name) }) : page.getByRole("article").filter({ hasText: rowan.name });
  await expect(rowanEntry).toContainText(messages.members.classes.E);
  await expect(rowanEntry.getByRole("link", { name: rowan.email })).toHaveAttribute("href", `mailto:${rowan.email}`);
  const skyEntry = desktop(info) ? page.getByRole("row", { name: new RegExp(sky.name) }) : page.getByRole("article").filter({ hasText: sky.name });
  await expect(skyEntry).toContainText(r.notShown);
  await expect(page.getByRole("link", { name: rowan.name })).toHaveCount(0);
  // The signed-in shell, with Roster selected (the phone's menu is in a drawer).
  if (desktop(info)) await expect(page.getByRole("link", { name: messages.nav.roster, exact: true })).toHaveAttribute("aria-current", "page");
});

test("the board sees every field, including what members hide, with links to member pages", async ({ page }, info) => {
  await signIn(page, await addMember(clubId, "membershipManager", `Board Roster ${run}`));
  const html = await rosterHtml(page);
  for (const shown of everyValue()) expect(html).toContain(shown);
  await expectFields(page, info, Object.keys(visibility) as (keyof typeof r.fields)[]);
  const skyEntry = desktop(info) ? page.getByRole("row", { name: new RegExp(sky.name) }) : page.getByRole("article").filter({ hasText: sky.name });
  // A call link leaves the extension out; the address keeps its line break.
  await expect(skyEntry.getByRole("link", { name: sky.phone })).toHaveAttribute("href", "tel:5550100");
  expect(await skyEntry.innerText()).toContain(sky.address);
  await page.getByRole("link", { name: sky.name }).click();
  await expect(page.getByRole("heading", { level: 1, name: new RegExp(sky.name) })).toBeVisible();
});

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`roster privacy, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("a member hides their email on the privacy page, and another member no longer sees it", async ({ page, browser }, info) => {
      const p = messages.rosterPrivacy;
      // A member with a current term, signing in.
      const email = await addMember(clubId, "member", `Private Roster ${run}${info.project.name}${colorScheme}`);
      await withClub(clubId, async (tx) => {
        const [found] = await tx.select({ id: person.id }).from(person).where(eq(person.email, email));
        const [type] = await tx.select({ id: membershipType.id }).from(membershipType).where(eq(membershipType.name, typeName));
        await createMembershipTerm(tx, "system", { personId: found!.id, membershipTypeId: type!.id, joinDate: "2026-03-01", status: "active" });
      });
      const other = await browser.newPage();
      await signIn(other, await addMember(clubId, "member", `Reader Roster ${run}`));
      expect(await rosterHtml(other)).toContain(email);

      await signIn(page, email);
      await page.goto("/account/roster");
      await expect(page.getByRole("heading", { level: 1, name: p.title })).toBeVisible();
      await expect(page.getByText(p.boardNote)).toBeVisible();
      // Email is members-only in this file, so its box says who sees it now.
      await expect(page.getByText(p.shownTo.members)).toBeVisible();
      await page.getByText(p.hideEmail).click();
      await page.getByRole("button", { name: p.save }).click();
      await expect(page.getByText(p.savedHidden.replace("{fields}", p.fields.email))).toBeVisible();
      await expect(page.getByRole("link", { name: p.viewRoster })).toHaveAttribute("href", "/roster");
      await page.reload();
      await expect(page.getByRole("checkbox", { name: new RegExp(p.hideEmail) })).toBeChecked();
      await expect(page.getByRole("checkbox", { name: new RegExp(p.hidePhone) })).not.toBeChecked();
      await expect(page.getByRole("checkbox", { name: new RegExp(p.hideAddress) })).not.toBeChecked();
      await expectAccessible(page);
      await page.mouse.move(0, 0);
      await page.screenshot({ path: `screenshots/roster-privacy-${info.project.name}-${colorScheme}.png`, fullPage: true });

      expect(await rosterHtml(other)).not.toContain(email);
      await other.close();
    });
  });
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`roster, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("the public and the member roster pass axe", async ({ page }, info) => {
      await rosterHtml(page);
      await expectAccessible(page);
      await shot(page, "roster-public", info.project.name, colorScheme);
      await signIn(page, await addMember(clubId, "member", `Shot Roster ${run}`));
      await rosterHtml(page);
      await expectAccessible(page);
      await shot(page, "roster-member", info.project.name, colorScheme);
    });
  });
}
