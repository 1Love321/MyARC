import { randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { and, asc, eq } from "drizzle-orm";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { applicationEvent, auditEntry, membershipType, withClub } from "../src/db/index.ts";
import {
  approveApplication,
  changeApplicationStatus,
  createApplication,
  createApplicationField,
  createMembershipType,
  getApplication,
  routeApplication,
  submitApplication,
  updateMemberRecord,
} from "../src/lib/membership/index.ts";
import { addMember, personIdOf, revokeMemberRole, seedClub } from "./support/seed.ts";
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
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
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
const auditedStatuses = async (id: string) =>
  (await withClub(clubId, (tx) => tx.select().from(auditEntry).where(and(eq(auditEntry.action, "application.status"), eq(auditEntry.targetId, id))).orderBy(asc(auditEntry.seq)))).map(
    (entry) => (entry.after as { status: string }).status,
  );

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

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`approval decisions, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("an approver opens a waiting application, asks for more information, then approves it once answered", async ({ page }, info) => {
      const name = `Quinn ${run} ${info.project.name} ${colorScheme}`;
      const { id } = await seedApplication(name, { lookup: "not_found" });
      await signIn(page, await addMember(clubId, "membershipManager"));
      await page.goto("/membership/approvals");
      await expect(page.getByRole("heading", { level: 1, name: a.title })).toBeVisible();
      await expect(page.getByRole("row", { name: new RegExp(name) })).toContainText(a.statuses.waiting_for_approval);
      await expectAccessible(page);
      await shot(page, "approvals-decide", info.project.name, colorScheme);

      await page.getByRole("link", { name, exact: true }).click();
      await expect(page.getByRole("heading", { level: 1, name: fill(a.pageTitle, { name }) })).toBeVisible();
      await expect(page.getByText(a.notFound)).toBeVisible();
      await expect(page.getByRole("definition").filter({ hasText: /^HF$/ })).toBeVisible();
      await expectAccessible(page);
      await shot(page, "approval-decide", info.project.name, colorScheme);

      // Asking needs a message: nothing changes, the error links to the field, and the buttons work again.
      await page.getByRole("button", { name: a.ask }).click();
      await expect(page.getByRole("link", { name: a.errors.message.required })).toBeVisible();
      expect(await statusOf(id)).toBe("waiting_for_approval");
      await expectAccessible(page);
      await shot(page, "approval-error", info.project.name, colorScheme);
      // The summary links to the message field.
      const target = await page.getByRole("link", { name: a.errors.message.required }).getAttribute("href");
      await expect(page.locator(target!)).toHaveAccessibleName(a.message);
      await page.getByLabel(a.message).fill("Which license class do you hold? N0CALL shows no license.");
      await page.getByRole("button", { name: a.ask }).click();
      await expect(page.getByText(a.saved.ask)).toBeVisible();
      await expect(page.getByText(a.emailed)).toBeVisible();
      await expect(page.getByText("Which license class do you hold?")).toBeVisible();
      expect(await statusOf(id)).toBe("needs_information");
      // While the applicant owes an answer, the approver can only write or reject.
      await expect(page.getByRole("button", { name: a.ask })).toHaveCount(0);
      await expect(page.getByRole("button", { name: a.approve })).toHaveCount(0);
      await expect(page.getByText(a.waitingHelp)).toBeVisible();

      // The applicant answers (the status page, part 4): the application goes back to the approver.
      await withClub(clubId, async (tx) => {
        await submitApplication(tx, "applicant", id, { message: "General, since 2020." });
        await routeApplication(tx, "applicant", id);
      });
      await page.reload();
      await expect(page.getByText("General, since 2020.")).toBeVisible();
      await page.getByRole("button", { name: a.approve }).click();
      await expect(page.getByText(a.saved.approve)).toBeVisible();
      await expect(page.getByRole("heading", { level: 2, name: a.decision })).toBeVisible();
      await expect(page.getByRole("link", { name: a.viewMember })).toBeVisible();
      await expect(page.getByText(a.notFound)).toHaveCount(0);
      await expectAccessible(page);
      await shot(page, "approval-decided", info.project.name, colorScheme);
      expect((await withClub(clubId, (tx) => getApplication(tx, id)))!.personId).toBeTruthy();
      expect(await auditedStatuses(id)).toEqual(["draft", "submitted", "waiting_for_approval", "needs_information", "submitted", "waiting_for_approval", "approved"]);
    });

    test("rejecting needs a message first, then asks in a dialog that names the applicant", async ({ page }, info) => {
      const name = `Sky ${run} ${info.project.name} ${colorScheme}`;
      const { id } = await seedApplication(name);
      await signIn(page, await addMember(clubId, "membershipManager"));
      await page.goto(`/membership/approvals/${id}`);
      await page.getByRole("button", { name: a.reject }).click();
      await expect(page.getByRole("alertdialog")).toHaveCount(0);
      await expect(page.getByLabel(a.message)).toBeFocused();
      await expect(page.locator(".ma-error").filter({ hasText: a.errors.message.required })).toBeVisible();
      await page.getByLabel(a.message).fill("We only take members who live in the county.");
      await page.getByRole("button", { name: a.reject }).click();
      const dialog = page.getByRole("alertdialog", { name: fill(a.rejectTitle, { name }) });
      await expect(dialog).toBeVisible();
      await expectAccessible(page);
      await shot(page, "approval-reject", info.project.name, colorScheme);
      await dialog.getByRole("button", { name: a.reject }).click();
      await expect(page.getByText(a.saved.reject)).toBeVisible();
      await expect(page.getByRole("button", { name: a.approve })).toHaveCount(0);
      const events = await withClub(clubId, (tx) => tx.select().from(applicationEvent).where(eq(applicationEvent.applicationId, id)));
      expect(events.at(-1)).toMatchObject({ toStatus: "rejected", message: "We only take members who live in the county.", fromApplicant: false });
      expect(await auditedStatuses(id)).toContain("rejected");
    });

    test("a decision after membership.approve is taken away changes nothing", async ({ page }, info) => {
      const { id } = await seedApplication(`Lee ${run} ${info.project.name} ${colorScheme}`);
      const email = await addMember(clubId, "membershipManager");
      await signIn(page, email);
      await page.goto(`/membership/approvals/${id}`);
      await revokeMemberRole(clubId, email, "membershipManager");
      await page.getByRole("button", { name: a.approve }).click();
      await expect(page.getByText(a.errors.forbidden)).toBeVisible();
      await expect(page.getByRole("table")).toHaveCount(0);
      await expectAccessible(page);
      expect(await statusOf(id)).toBe("waiting_for_approval");
    });
  });
}

test("an approver sends a message with the keyboard alone, and it is recorded and audited", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Changes club data; one project is enough.");
  const { id } = await seedApplication(`Kai ${run} keyboard`);
  await signIn(page, await addMember(clubId, "membershipManager"));
  // Wait until the page is interactive, so keys reach React's handlers.
  await page.goto(`/membership/approvals/${id}`, { waitUntil: "networkidle" });
  await page.getByLabel(a.message).focus();
  await page.keyboard.type("Welcome! We meet on the first Tuesday.");
  // From the message: Approve, Ask for more information, then Send message.
  for (let i = 0; i < 3; i++) await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: a.send })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText(a.saved.message)).toBeVisible();
  await expect(page.getByText("Welcome! We meet on the first Tuesday.")).toBeVisible();
  expect(await statusOf(id)).toBe("waiting_for_approval");
  const audits = await withClub(clubId, (tx) => tx.select().from(auditEntry).where(and(eq(auditEntry.action, "application.message"), eq(auditEntry.targetId, id))));
  expect(audits).toHaveLength(1);
  expect(JSON.stringify(audits[0]!.after)).not.toContain("Welcome");
});

test("refusals say nothing was changed: a call sign on file, and a status that changed meanwhile", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Changes club data; one project is enough.");
  const taken = await seedApplication(`Max ${run} taken`);
  const holder = await personIdOf(clubId, await addMember(clubId, undefined, `Holder ${run}`));
  await withClub(clubId, (tx) => updateMemberRecord(tx, "system", holder, { callSign: taken.sign }));
  await signIn(page, await addMember(clubId, "membershipManager"));
  await page.goto(`/membership/approvals/${taken.id}`);
  await page.getByRole("button", { name: a.approve }).click();
  await expect(page.getByRole("alert").filter({ hasText: a.failedTitle })).toContainText(a.errors.callSign.taken);
  await expect(page.getByLabel(a.message)).not.toHaveAttribute("aria-invalid", "true");
  expect(await statusOf(taken.id)).toBe("waiting_for_approval");
  await expectAccessible(page);

  const moved = await seedApplication(`Nia ${run} moved`);
  await page.goto(`/membership/approvals/${moved.id}`);
  await withClub(clubId, (tx) => changeApplicationStatus(tx, "system", moved.id, "rejected", { message: "Decided elsewhere." }));
  await page.getByLabel(a.message).fill("Which bands?");
  await page.getByRole("button", { name: a.ask }).click();
  await expect(page.getByRole("alert").filter({ hasText: a.failedTitle })).toContainText(a.errors.status.notAllowed);
  expect(await statusOf(moved.id)).toBe("rejected");

  // A message, which the library would add to any application, is refused once it is decided.
  const late = await seedApplication(`Ora ${run} late`);
  await page.goto(`/membership/approvals/${late.id}`);
  await withClub(clubId, (tx) => changeApplicationStatus(tx, "system", late.id, "rejected", { message: "Decided elsewhere." }));
  await page.getByLabel(a.message).fill("Are you still interested?");
  await page.getByRole("button", { name: a.send }).click();
  await expect(page.getByRole("alert").filter({ hasText: a.failedTitle })).toContainText(a.errors.status.notAllowed);
  const lateEvents = await withClub(clubId, (tx) => tx.select().from(applicationEvent).where(eq(applicationEvent.applicationId, late.id)));
  expect(lateEvents.some((event) => event.message === "Are you still interested?")).toBe(false);
});

test("after a decision the page says whether the applicant was emailed, and ignores an unknown error", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Reads club data; one project is enough.");
  const { id } = await seedApplication(`Pia ${run} notices`);
  await signIn(page, await addMember(clubId, "membershipManager"));
  await page.goto(`/membership/approvals/${id}?saved=message&emailed=notSetUp`);
  await expect(page.getByText(a.notEmailed)).toBeVisible();
  await page.goto(`/membership/approvals/${id}?saved=message&emailed=failed`);
  await expect(page.getByText(a.emailFailed)).toBeVisible();
  await page.goto(`/membership/approvals/${id}?error=toString`);
  await expect(page.getByRole("alert").filter({ hasText: a.failedTitle })).toContainText(a.errors.failed);
  await expectAccessible(page);
});

test("the membership manager sets a type to automatic approval on the type form", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Changes club data; one project is enough.");
  const t = messages.membershipTypes;
  const name = `Auto ${run}`;
  const typeId = await withClub(clubId, (tx) =>
    createMembershipType(tx, "system", { name, priceCents: 0, termMonths: 12, renewalModel: "anniversary", proration: "none", votes: true, eligibilityNotes: "", householdAllowed: false }),
  );
  await signIn(page, await addMember(clubId, "membershipManager"));
  await page.goto(`/admin/membership/types/${typeId}`);
  await expect(page.getByRole("button", { name: new RegExp(t.fields.approvalMode) })).toContainText(t.approvalModes.manual);
  await page.getByRole("button", { name: new RegExp(t.fields.approvalMode) }).click();
  await page.getByRole("option", { name: t.approvalModes.automatic }).click();
  await expectAccessible(page);
  await page.getByRole("button", { name: t.save }).click();
  await expect(page).toHaveURL(/\/admin\/membership\/types$/);
  const [row] = await withClub(clubId, (tx) => tx.select({ mode: membershipType.approvalMode }).from(membershipType).where(eq(membershipType.id, typeId)));
  expect(row!.mode).toBe("automatic");
});
