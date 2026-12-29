import { randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { withClub } from "../src/db/index.ts";
import {
  approveApplication,
  changeApplicationStatus,
  createApplication,
  createApplicationField,
  createMembershipType,
  getApplication,
  routeApplication,
  submitApplication,
} from "../src/lib/membership/index.ts";
import { addMember, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// WCAG 2.2 AA is the floor (ADR 0013). Sample data only.
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const a = messages.approvals;
const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, key: string) => values[key]!);

let clubId: string;
// The database outlives a run, so each run's sample applications get their own names and call signs.
const run = randomBytes(2).toString("hex").toUpperCase();
const callSign = () => `N0${randomBytes(3).toString("hex").replace(/\d/g, (d) => "ABCDEFGHIJ"[Number(d)]!).toUpperCase().slice(0, 4)}`;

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

/** A submitted application with one extra question answered, routed as the app would. Returns its ID and call sign. */
async function seedApplication(name: string, options: { lookup?: "found" | "not_found"; priceCents?: number } = {}) {
  const sign = callSign();
  const id = await withClub(clubId, async (tx) => {
    const typeId = await createMembershipType(tx, "system", {
      name: `Individual ${name}`,
      priceCents: options.priceCents ?? 0,
      termMonths: 12,
      renewalModel: "anniversary",
      proration: "none",
      votes: true,
      eligibilityNotes: "",
      householdAllowed: false,
    });
    const band = await createApplicationField(tx, "system", typeId, { label: "Favorite band", helpText: "", kind: "choice", choices: ["2 m", "HF"], required: true });
    const created = await createApplication(tx, "applicant", {
      membershipTypeId: typeId,
      name,
      email: `applicant-${randomBytes(4).toString("hex")}@example.org`,
      callSign: sign,
      licenseClass: "General",
      licenseExpiresOn: "2034-05-01",
      licenseLookup: options.lookup ?? "found",
      answers: { [band]: "HF" },
    });
    await submitApplication(tx, "applicant", created);
    await routeApplication(tx, "applicant", created);
    return created;
  });
  return { id, sign };
}

const statusOf = async (id: string) => (await withClub(clubId, (tx) => getApplication(tx, id)))!.status;

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`approvals, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("an approver opens a waiting application from the queue and sees its details, answers and history", async ({ page }, info) => {
      const name = `Pat ${run} ${info.project.name} ${colorScheme}`;
      const { id, sign } = await seedApplication(name, { lookup: "not_found", priceCents: 2500 });
      await withClub(clubId, (tx) => changeApplicationStatus(tx, "system", id, "needs_information", { message: "Which license class do you hold?" }));
      await signIn(page, await addMember(clubId, "membershipManager"));
      await page.goto("/membership/approvals");
      await expect(page.getByRole("heading", { level: 1, name: a.title })).toBeVisible();
      await expect(page.getByRole("row", { name: new RegExp(name) })).toContainText(a.statuses.needs_information);
      await expectAccessible(page);
      await shot(page, "approvals", info.project.name, colorScheme);

      await page.getByRole("link", { name, exact: true }).click();
      await expect(page.getByRole("heading", { level: 1, name: fill(a.pageTitle, { name }) })).toBeVisible();
      await expect(page.getByText(a.notFound)).toBeVisible();
      await expect(page.getByRole("definition").filter({ hasText: sign })).toBeVisible();
      await expect(page.getByRole("definition").filter({ hasText: /^HF$/ })).toBeVisible();
      await expect(page.getByRole("definition").filter({ hasText: "$25.00" })).toBeVisible();
      await expect(page.getByRole("definition").filter({ hasText: "$0.00" })).toBeVisible();
      await expect(page.getByText("Which license class do you hold?")).toBeVisible();
      await expect(page.getByText(fill(a.statusChange, { status: a.statuses.needs_information }))).toBeVisible();
      await expectAccessible(page);
      await shot(page, "approval", info.project.name, colorScheme);
    });

    test("a decided application shows the decision and a link to the new member", async ({ page }, info) => {
      const name = `Robin ${run} ${info.project.name} ${colorScheme}`;
      const { id } = await seedApplication(name, { lookup: "not_found" });
      await withClub(clubId, (tx) => approveApplication(tx, "system", id));
      await signIn(page, await addMember(clubId, "membershipManager"));
      await page.goto(`/membership/approvals/${id}`);
      await expect(page.getByRole("heading", { level: 2, name: a.decision })).toBeVisible();
      await expect(page.getByRole("link", { name: a.viewMember })).toBeVisible();
      await expect(page.getByText(a.notFound)).toHaveCount(0);
      await expectAccessible(page);
      await shot(page, "approval-approved", info.project.name, colorScheme);
    });
  });
}

test("a member gets no approvals pages, and an approver gets not found for an unknown application", async ({ page }) => {
  const { id } = await seedApplication(`Lee ${run} refused`);
  await signIn(page, await addMember(clubId, "member"));
  expect((await page.goto("/membership/approvals"))?.status()).toBe(404);
  expect((await page.goto(`/membership/approvals/${id}`))?.status()).toBe(404);
  await signIn(page, await addMember(clubId, "membershipManager"));
  expect((await page.goto("/membership/approvals/00000000-0000-4000-8000-000000000000"))?.status()).toBe(404);
  expect((await page.goto("/membership/approvals/not-an-id"))?.status()).toBe(404);
});

test("the queue lists applications waiting for approval, information or payment, oldest first, with the menu item", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Reads club data; one project is enough, and the menu is in the sidebar there.");
  const waiting = await seedApplication(`Ann ${run} waiting`);
  const unpaid = await seedApplication(`Bo ${run} unpaid`, { priceCents: 2500 });
  const asked = await seedApplication(`Cy ${run} asked`);
  await withClub(clubId, (tx) => changeApplicationStatus(tx, "system", asked.id, "needs_information", { message: "Which bands?" }));
  const decided = await seedApplication(`Di ${run} decided`);
  await withClub(clubId, (tx) => changeApplicationStatus(tx, "system", decided.id, "rejected", { message: "Not in the county." }));
  await signIn(page, await addMember(clubId, "membershipManager"));
  await page.goto("/membership/approvals");
  await expect(page.getByRole("link", { name: messages.nav.approvals })).toHaveAttribute("aria-current", "page");
  const texts = await page.getByRole("row").allInnerTexts();
  const position = (who: string) => texts.findIndex((text) => text.includes(`${who} ${run}`));
  expect([position("Ann"), position("Bo"), position("Cy")].every((index, i, all) => index >= 0 && (i === 0 || index > all[i - 1]!))).toBe(true);
  expect(position("Di")).toBe(-1);
  await expect(page.getByRole("row", { name: new RegExp(`Bo ${run} unpaid`) })).toContainText(a.statuses.waiting_for_payment);
  await expect(page.getByRole("row", { name: new RegExp(`Cy ${run} asked`) })).toContainText(a.statuses.needs_information);
  await expect(page.getByRole("row", { name: new RegExp(`Ann ${run} waiting`) })).toContainText(waiting.sign);
  expect(await statusOf(unpaid.id)).toBe("waiting_for_payment");
});
