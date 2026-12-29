import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { eq } from "drizzle-orm";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { person, role, roleGrant, rolePermission, withClub } from "../src/db/index.ts";
import { setRosterPreference } from "../src/lib/membership/index.ts";
import { addMember, personIdOf, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// Phone and address on the member page and its edit page (docs/specs/roster.md, part 4).
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const m = messages.members;
let clubId: string;

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
});

async function expectAccessible(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
  expect((await new AxeBuilder({ page }).withTags(wcagTags).analyze()).violations).toEqual([]);
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`member contact, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("the membership manager records a phone and an address, and sees them on the member page", async ({ page }, info) => {
      const memberId = await personIdOf(clubId, await addMember(clubId, undefined, `Contact Sample ${colorScheme}`));
      await withClub(clubId, (tx) => setRosterPreference(tx, "system", memberId, { hideAddress: true }));
      await signIn(page, await addMember(clubId, "membershipManager", `Contact Manager ${colorScheme}`));
      // Nothing recorded yet; the hidden address says so even while it is empty.
      await page.goto(`/membership/members/${memberId}`);
      const contact = page.getByRole("region", { name: m.contact });
      await expect(contact.getByRole("definition").filter({ hasText: m.notSet })).toHaveCount(2);
      await expect(contact.getByText(m.hiddenFromMembers)).toHaveCount(1);
      await page.getByRole("link", { name: m.edit }).click();
      await expect(page.getByLabel(m.phone)).toHaveAttribute("maxlength", "40");

      // A refused save (here a bad call sign) changes nothing, keeps phone and address out of the address, and says they were reset.
      await page.getByLabel(m.callSign).fill("N0 BAD");
      await page.getByLabel(m.phone).fill("555-0999");
      await page.getByRole("button", { name: m.save }).click();
      await expect(page.locator(".ma-error").filter({ hasText: m.errors.callSign.invalid })).toBeVisible();
      await expect(page.getByText(m.contactReset)).toBeVisible();
      expect(page.url()).not.toContain("555-0999");
      expect(await page.content()).not.toContain("555-0999");
      const [unchanged] = await withClub(clubId, (tx) => tx.select({ phone: person.phone }).from(person).where(eq(person.id, memberId)));
      expect(unchanged?.phone).toBeNull();
      await page.getByLabel(m.callSign).fill("");

      await page.getByLabel(m.phone).fill("555-0142");
      await page.getByLabel(m.address).fill("42 Sample Lane\nPhoenix AZ");
      await expectAccessible(page);
      await page.getByRole("button", { name: m.save }).click();
      await expect(page.getByRole("heading", { level: 2, name: m.contact })).toBeVisible();
      await expect(contact.getByRole("definition").filter({ hasText: "555-0142" })).toBeVisible();
      expect(await contact.getByRole("definition").filter({ hasText: "42 Sample Lane" }).innerText()).toContain("42 Sample Lane\nPhoenix AZ");
      await expect(contact.getByRole("definition").filter({ hasText: "42 Sample Lane" })).toContainText(m.hiddenFromMembers);
      await expectAccessible(page);
      await page.screenshot({ path: `screenshots/member-contact-${info.project.name}-${colorScheme}.png`, fullPage: true });
      const [stored] = await withClub(clubId, (tx) => tx.select({ phone: person.phone, address: person.address }).from(person).where(eq(person.id, memberId)));
      expect(stored).toEqual({ phone: "555-0142", address: "42 Sample Lane\nPhoenix AZ" });
    });
  });
}

test("someone with membership.view but not directory.viewAll sees no contact details", async ({ page }) => {
  const memberId = await personIdOf(clubId, await addMember(clubId, undefined, "Contact Hidden Sample"));
  await withClub(clubId, (tx) => tx.update(person).set({ phone: "555-0177", address: "77 Hidden Way" }).where(eq(person.id, memberId)));
  const [{ email: memberEmail }] = (await withClub(clubId, (tx) => tx.select({ email: person.email }).from(person).where(eq(person.id, memberId)))) as [{ email: string }];
  const email = await addMember(clubId, undefined, "Contact Viewer");
  const viewerId = await personIdOf(clubId, email);
  await withClub(clubId, async (tx) => {
    const [added] = await tx.insert(role).values({ key: randomUUID() }).returning({ id: role.id });
    await tx.insert(rolePermission).values({ roleId: added!.id, permission: "membership.view" });
    await tx.insert(roleGrant).values({ roleId: added!.id, personId: viewerId });
  });
  await signIn(page, email);
  const response = await page.goto(`/membership/members/${memberId}`);
  await expect(page.getByRole("heading", { level: 2, name: m.license })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: m.contact })).toHaveCount(0);
  const html = await response!.text();
  for (const hidden of ["555-0177", "77 Hidden Way", memberEmail]) expect(html, hidden).not.toContain(hidden);
});

test("a membership manager without directory.viewAll gets no phone or address fields, and a forged save doesn't change them", async ({ page }) => {
  const memberId = await personIdOf(clubId, await addMember(clubId, undefined, "Contact Forged Sample"));
  const email = await addMember(clubId, undefined, "Contact Manager Without ViewAll");
  const managerId = await personIdOf(clubId, email);
  await withClub(clubId, async (tx) => {
    const [added] = await tx.insert(role).values({ key: randomUUID() }).returning({ id: role.id });
    await tx.insert(rolePermission).values([
      { roleId: added!.id, permission: "membership.view" },
      { roleId: added!.id, permission: "membership.manage" },
    ]);
    await tx.insert(roleGrant).values({ roleId: added!.id, personId: managerId });
  });
  await signIn(page, email);
  await page.goto(`/membership/members/${memberId}/edit`);
  await expect(page.getByLabel(m.callSign)).toBeVisible();
  await expect(page.getByLabel(m.phone)).toHaveCount(0);
  await expect(page.getByLabel(m.address)).toHaveCount(0);
  // Add the fields by hand, as a forged request would, and save.
  await page.evaluate(() => {
    const form = document.querySelector("form")!;
    for (const [name, value] of [["phone", "555-0666"], ["address", "6 Forged Street"]]) {
      const input = document.createElement("input");
      input.type = "hidden";
      input.name = name!;
      input.value = value!;
      form.append(input);
    }
  });
  await page.getByRole("button", { name: m.save }).click();
  await expect(page.getByRole("heading", { level: 2, name: m.license })).toBeVisible();
  const [stored] = await withClub(clubId, (tx) => tx.select({ phone: person.phone, address: person.address }).from(person).where(eq(person.id, memberId)));
  expect(stored).toEqual({ phone: null, address: null });
});
