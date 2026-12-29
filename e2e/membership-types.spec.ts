import { randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { formatCalendarDate, formatMoney } from "../src/lib/format.ts";
import { clubDate, termFor, type TermRules } from "../src/lib/membership/rules.ts";
import { getSetting } from "../src/lib/settings/index.ts";
import { addMember, addMembershipType, membershipTypeNamed, revokeMemberRole, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// WCAG 2.2 AA is the floor (ADR 0013).
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const m = messages.membershipTypes;
const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, key: string) => values[key]!);

let clubId: string;
// The database outlives a run, so each run's sample types get their own names.
const run = randomBytes(2).toString("hex").toUpperCase();

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
});

async function expectAccessible(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
  const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
  expect(results.violations).toEqual([]);
}

const shot = (page: Page, screen: string, project: string, theme: string) =>
  page.screenshot({ path: `screenshots/${screen}-${project}-${theme}.png`, fullPage: true });

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`membership types, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("the membership manager sees every type with its price, term and status", async ({ page }, info) => {
      const tag = `${run} ${info.project.name} ${colorScheme}`;
      await addMembershipType(clubId, { name: `Full N0CALL ${tag}`, priceCents: 2400, termMonths: 12, renewalModel: "calendar_year" });
      await addMembershipType(clubId, { name: `Life N0CALL ${tag}`, priceCents: 0, termMonths: null });
      await addMembershipType(clubId, { name: `Old N0CALL ${tag}`, priceCents: 1500, termMonths: 6, renewalModel: "anniversary", retired: true });
      await addMembershipType(clubId, { name: `Club N0CALL ${tag}`, priceCents: 5000, termMonths: 24, renewalModel: "fiscal_year" });

      await signIn(page, await addMember(clubId, "membershipManager"));
      // The item is in the officers group of the menu.
      const officers = page.getByRole("list", { name: messages.nav.officers, includeHidden: true }).first();
      await officers.getByRole("link", { name: messages.nav.membershipTypes, includeHidden: true }).first().dispatchEvent("click");
      await expect(page.getByRole("heading", { level: 1, name: m.title })).toBeVisible();
      await expect(page.getByText(/^\d+ membership types, \d+ retired\./)).toBeVisible();
      await expect(page.getByRole("link", { name: m.add })).toHaveAttribute("href", "/admin/membership/types/new");

      const full = page.getByRole("row", { name: new RegExp(`^Full N0CALL ${tag}`) });
      await expect(full.getByRole("cell", { name: "$24.00" })).toBeVisible();
      await expect(full.getByRole("cell", { name: "Calendar year" })).toBeVisible();
      await expect(full.getByText(m.retired)).toHaveCount(0);
      await expect(full.getByRole("link", { name: fill(m.editLabel, { name: `Full N0CALL ${tag}` }) })).toBeVisible();

      const life = page.getByRole("row", { name: new RegExp(`^Life N0CALL ${tag}`) });
      await expect(life.getByRole("cell", { name: m.free })).toBeVisible();
      await expect(life.getByRole("cell", { name: m.neverExpires })).toBeVisible();

      const old = page.getByRole("row", { name: new RegExp(`^Old N0CALL ${tag}`) });
      await expect(old.getByRole("cell", { name: "6 months from joining" })).toBeVisible();
      await expect(old.getByText(m.retired)).toBeVisible();

      const club = page.getByRole("row", { name: new RegExp(`^Club N0CALL ${tag}`) });
      await expect(club.getByRole("cell", { name: "2 fiscal years" })).toBeVisible();

      // Ordered by name, retired types included.
      const names = (await page.getByRole("row").allTextContents()).filter((text) => text.includes(tag)).map((text) => text.slice(0, 4));
      expect(names).toEqual(["Club", "Full", "Life", "Old "]);
      await expect(old.getByRole("link")).toHaveCount(0);

      await expectAccessible(page);
      await shot(page, "membership-types", info.project.name, colorScheme);
    });
  });
}

test("someone without membership.manage gets no menu item and no page", async ({ page }) => {
  await signIn(page, await addMember(clubId, "treasurer"));
  await expect(page.getByRole("link", { name: messages.nav.dashboard, includeHidden: true }).first()).toBeAttached();
  await expect(page.getByRole("link", { name: messages.nav.membershipTypes, includeHidden: true })).toHaveCount(0);
  expect((await page.goto("/admin/membership/types"))?.status()).toBe(404);
});

// The preview as the form should show it today, worked out with the same rules on the club's date.
async function expectedPreview(rules: TermRules): Promise<string> {
  const today = clubDate(new Date(), await getSetting(clubId, "club.timeZone"));
  const term = termFor(rules, today, await getSetting(clubId, "club.fiscalYearStart"));
  const price = formatMoney(term.priceCents);
  return term.end === null
    ? fill(m.previewForever, { start: formatCalendarDate(term.start), price })
    : fill(m.preview, { start: formatCalendarDate(term.start), end: formatCalendarDate(term.end), price });
}

const status = (page: Page, text: string) => page.getByRole("status").filter({ hasText: text });

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`membership type form, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("the manager adds, edits and retires a type, with a preview and field errors", async ({ page }, info) => {
      const name = `Form N0CALL ${run} ${info.project.name} ${colorScheme}`;
      await signIn(page, await addMember(clubId, "membershipManager"));
      await page.goto("/admin/membership/types");
      await page.getByRole("link", { name: m.add }).click();
      await expect(page.getByRole("heading", { level: 1, name: m.addTitle })).toBeVisible();
      const nameField = page.getByRole("textbox", { name: m.fields.name, exact: true });
      const price = page.getByRole("textbox", { name: m.fields.price, exact: true });
      const months = page.getByRole("textbox", { name: m.fields.termMonths, exact: true });

      // The preview follows the fields: monthly proration, never expires, and a term the rules refuse.
      await nameField.fill(name);
      await price.fill("24");
      await page.getByRole("button", { name: new RegExp(m.fields.proration) }).click();
      await page.getByRole("option", { name: m.proration.monthly }).click();
      await expect(page.getByText(await expectedPreview({ priceCents: 2400, termMonths: 12, renewalModel: "calendar_year", proration: "monthly" }))).toBeVisible();
      await page.getByText(m.fields.neverExpires).click();
      await expect(page.getByRole("checkbox", { name: m.fields.neverExpires })).toBeChecked();
      await expect(months).toHaveCount(0);
      await expect(page.getByText(await expectedPreview({ priceCents: 2400, termMonths: null, renewalModel: "calendar_year", proration: "monthly" }))).toBeVisible();
      await page.getByText(m.fields.neverExpires).click();
      await months.fill("18");
      await expect(page.getByText(m.errors.termMonths.wholeYears)).toBeVisible();
      await months.fill("12");
      await expectAccessible(page);
      await shot(page, "membership-type-form", info.project.name, colorScheme);

      // A price that isn't money: the summary is focused and links to the field, which says how to fix it. Nothing is saved.
      await price.fill("twenty");
      await page.getByRole("button", { name: m.save }).click();
      const summary = page.getByRole("alert").filter({ hasText: m.invalid });
      await expect(summary).toBeVisible();
      await expect(summary.locator("..")).toBeFocused();
      await expect(summary.getByRole("link", { name: m.errors.priceCents.notMoney })).toHaveAttribute("href", "#type-price");
      await expect(price).toHaveAttribute("aria-invalid", "true");
      await expect(price).toHaveAccessibleDescription(new RegExp(m.errors.priceCents.notMoney));
      await expect(nameField).toHaveValue(name);
      expect(await membershipTypeNamed(clubId, name)).toBeUndefined();
      await expectAccessible(page);
      await shot(page, "membership-type-form-error", info.project.name, colorScheme);
      await price.fill("24");
      await expect(price).not.toHaveAttribute("aria-invalid", "true");
      await page.getByRole("button", { name: m.save }).click();

      // Back on the list: a focused message, dropped from the address so a reload doesn't repeat it.
      const added = status(page, fill(m.added, { name }));
      await expect(added).toBeVisible();
      await expect(added.locator("..")).toBeFocused();
      await expect(page).toHaveURL(/\/admin\/membership\/types$/);
      expect(await membershipTypeNamed(clubId, name)).toMatchObject({ priceCents: 2400, proration: "monthly", termMonths: 12, votes: true, householdAllowed: false });

      // Edit: the form is filled with the type's values.
      await page.getByRole("link", { name: fill(m.editLabel, { name }) }).click();
      await expect(page.getByRole("heading", { level: 1, name: fill(m.editTitle, { name }) })).toBeVisible();
      await expect(page).toHaveTitle(new RegExp(fill(m.editTitle, { name })));
      await expect(nameField).toHaveValue(name);
      await expect(price).toHaveValue("24.00");
      await expect(months).toHaveValue("12");
      await expect(page.getByRole("button", { name: new RegExp(m.fields.proration) })).toContainText(m.proration.monthly);
      await expect(page.getByRole("checkbox", { name: m.fields.votes })).toBeChecked();
      await expect(page.getByRole("checkbox", { name: m.fields.householdAllowed })).not.toBeChecked();
      await price.fill("$30");
      await page.getByText(m.fields.householdAllowed).click();
      await page.getByRole("textbox", { name: m.fields.eligibilityNotes }).fill("Licensed amateurs");
      await page.getByRole("button", { name: m.save }).click();
      await expect(status(page, fill(m.updated, { name }))).toBeVisible();
      expect(await membershipTypeNamed(clubId, name)).toMatchObject({ priceCents: 3000, householdAllowed: true, eligibilityNotes: "Licensed amateurs" });

      // Retire, confirmed in a dialog that names the type.
      await page.getByRole("link", { name: fill(m.editLabel, { name }) }).click();
      await page.getByRole("button", { name: m.retire }).click();
      const dialog = page.getByRole("alertdialog", { name: fill(m.retireTitle, { name }) });
      await expect(dialog).toBeVisible();
      await expectAccessible(page);
      await shot(page, "membership-type-retire", info.project.name, colorScheme);
      await dialog.getByRole("button", { name: m.retire }).click();
      const retired = status(page, fill(m.retiredDone, { name }));
      await expect(retired).toBeVisible();
      await expect(retired.locator("..")).toBeFocused();
      const row = page.getByRole("row", { name: new RegExp(`^${name}`) });
      await expect(row.getByText(m.retired)).toBeVisible();
      await expectAccessible(page);
      await shot(page, "membership-types-saved", info.project.name, colorScheme);
      const id = (await membershipTypeNamed(clubId, name))!.id;
      expect((await membershipTypeNamed(clubId, name))!.retiredAt).not.toBeNull();
      expect((await page.goto(`/admin/membership/types/${id}`))?.status()).toBe(404);
    });
  });
}

test("a name another type has is refused by the server, tied to the field, and nothing is saved", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Changes club data; one project is enough.");
  const taken = `Taken N0CALL ${run}`;
  await addMembershipType(clubId, { name: taken });
  await signIn(page, await addMember(clubId, "membershipManager"));
  await page.goto("/admin/membership/types/new");
  const nameField = page.getByRole("textbox", { name: m.fields.name, exact: true });
  await nameField.fill(taken);
  await page.getByRole("textbox", { name: m.fields.price, exact: true }).fill("5");
  await page.getByRole("button", { name: m.save }).click();
  await expect(page.getByRole("alert").filter({ hasText: m.invalid }).getByRole("link", { name: m.errors.name.taken })).toHaveAttribute("href", "#type-name");
  await expect(nameField).toHaveAttribute("aria-invalid", "true");
  await expect(nameField).toHaveAccessibleDescription(new RegExp(m.errors.name.taken));
  // The existing type is untouched: still free, not the $5.00 typed here.
  expect((await membershipTypeNamed(clubId, taken))?.priceCents).toBe(0);
});

test("retiring after losing membership.manage changes nothing and says so in the dialog", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Changes club data; one project is enough.");
  const name = `Keep N0CALL ${run}`;
  const id = await addMembershipType(clubId, { name });
  const email = await addMember(clubId, "membershipManager");
  await signIn(page, email);
  await page.goto(`/admin/membership/types/${id}`);
  await page.getByRole("button", { name: m.retire }).click();
  await revokeMemberRole(clubId, email, "membershipManager");
  await page.getByRole("alertdialog").getByRole("button", { name: m.retire }).click();
  await expect(page.getByRole("alertdialog").getByRole("alert")).toHaveText(m.retireForbidden);
  expect((await membershipTypeNamed(clubId, name))?.retiredAt).toBeNull();
});

test("a retired type has no edit page", async ({ page }) => {
  const id = await addMembershipType(clubId, { name: `Gone N0CALL ${run} ${randomBytes(2).toString("hex")}`, retired: true });
  await signIn(page, await addMember(clubId, "membershipManager"));
  expect((await page.goto(`/admin/membership/types/${id}`))?.status()).toBe(404);
});

test("saving after losing membership.manage changes nothing and says so", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Changes club data; one project is enough.");
  const name = `Lost N0CALL ${run}`;
  const email = await addMember(clubId, "membershipManager");
  await signIn(page, email);
  await page.goto("/admin/membership/types/new");
  await page.getByRole("textbox", { name: m.fields.name, exact: true }).fill(name);
  await page.getByRole("textbox", { name: m.fields.price, exact: true }).fill("10");
  await revokeMemberRole(clubId, email, "membershipManager");
  await page.getByRole("button", { name: m.save }).click();
  await expect(page.getByRole("alert").filter({ hasText: m.forbidden })).toBeVisible();
  expect(await membershipTypeNamed(clubId, name)).toBeUndefined();
});
