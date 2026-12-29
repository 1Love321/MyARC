import { randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { and, asc, eq } from "drizzle-orm";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { applicationEvent, auditEntry, withClub } from "../src/db/index.ts";
import { approveApplication, changeApplicationStatus, createApplication, createMembershipType, getApplication, routeApplication, submitApplication } from "../src/lib/membership/index.ts";
import { applicationStatusKey, applicationStatusUrl } from "../src/lib/membership/notify.ts";
import { recordEvent } from "../src/lib/payments/index.ts";
import { setSetting } from "../src/lib/settings/index.ts";
import { clubNameOf, seedClub } from "./support/seed.ts";

// WCAG 2.2 AA is the floor (ADR 0013). Sample data only. The applicant is signed out throughout.
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const s = messages.applicationStatus;
const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, key: string) => values[key]!);

let clubId: string;
// The database outlives a run, so each run's sample applications get their own names.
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

/** A submitted, routed application; with a price it waits for payment, without one for approval. */
async function seedApplication(name: string, priceCents = 0): Promise<string> {
  return withClub(clubId, async (tx) => {
    const typeId = await createMembershipType(tx, "system", {
      name: `Individual ${name}`,
      priceCents,
      termMonths: 12,
      renewalModel: "anniversary",
      proration: "none",
      votes: true,
      eligibilityNotes: "",
      householdAllowed: false,
    });
    const id = await createApplication(tx, "applicant", { membershipTypeId: typeId, name, email: `applicant-${randomBytes(4).toString("hex")}@example.org` });
    await submitApplication(tx, "applicant", id);
    await routeApplication(tx, "applicant", id);
    return id;
  });
}

/** The status link's path and query, as the club's emails give it. */
const statusPath = async (id: string) => {
  const url = new URL(await applicationStatusUrl(clubId, id));
  return `${url.pathname}${url.search}`;
};

const MANUAL = "Zelle to treasurer@example.org, or bring cash or a check to any club meeting.";

/** A payment for the application, as a verified webhook records it. */
const pay = (applicationId: string, grossCents: number) =>
  withClub(clubId, (tx) =>
    recordEvent(tx, "test", {
      kind: "payment",
      eventId: `evt_${randomBytes(6).toString("hex")}`,
      type: "checkout.completed",
      providerPaymentId: `pay_${randomBytes(6).toString("hex")}`,
      grossCents,
      feeCents: 0,
      currency: "USD",
      paidAt: new Date(),
      payerPersonId: null,
      purposeType: "application",
      purposeId: applicationId,
    }),
  );

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`application status, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    // The processors' keys are shared with the payment settings tests, so this checks only what doesn't depend on them
    // (the buttons are checked in load.test.ts and without a live processor call).
    test("the applicant reads how to pay, and sees the result back from checkout", async ({ page }, info) => {
      await setSetting(clubId, "payments.manualInstructions", MANUAL);
      const id = await seedApplication(`Ed ${run} ${info.project.name} ${colorScheme}`, 2400);
      const path = await statusPath(id);
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 2, name: fill(s.payTitle, { amount: "$24.00" }) })).toBeVisible();
      await expect(page.getByText(MANUAL)).toBeVisible();
      await expectAccessible(page);
      await shot(page, "application-status-pay", info.project.name, colorScheme);

      await page.goto(`${path}&checkout=cancelled`);
      await expect(page.getByRole("status").filter({ hasText: s.cancelledText })).toBeVisible();
      await page.goto(`${path}&payError=failed`);
      await expect(page.getByText(s.payErrors.failed)).toBeVisible();
      await expectAccessible(page);
      // Back from checkout before the webhook: the page says it waits for the processor.
      // No processor is offered meanwhile, so nobody pays twice; the club's other ways stay, and the address keeps the result.
      await page.goto(`${path}&checkout=done`);
      await expect(page.getByText(s.confirmingText)).toBeVisible();
      await expect(page.getByRole("button", { name: /^Pay with / })).toHaveCount(0);
      await expect(page.getByText(MANUAL)).toBeVisible();
      await expect(page).toHaveURL(/[?&]checkout=done(&|$)/);
      await expectAccessible(page);
      await shot(page, "application-status-confirming", info.project.name, colorScheme);
      // The webhook arrives later and completes the application; the page reads itself again and says it was received.
      await pay(id, 2400);
      await expect(page.getByText(s.paidText)).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText(s.statuses.waiting_for_approval, { exact: true })).toBeVisible();
      await expectAccessible(page);
      await shot(page, "application-status-paid", info.project.name, colorScheme);
    });

    test("the applicant reads the club's question and answers it, and the application goes back to the club", async ({ page }, info) => {
      const name = `Pat ${run} ${info.project.name} ${colorScheme}`;
      const id = await seedApplication(name);
      await withClub(clubId, (tx) => changeApplicationStatus(tx, "00000000-0000-4000-8000-000000000001", id, "needs_information", { message: "Which license class do you hold?" }));
      await page.goto(await statusPath(id));
      await expect(page.getByRole("heading", { level: 1, name: fill(s.title, { name }) })).toBeVisible();
      await expect(page.getByText(s.statuses.needs_information)).toBeVisible();
      await expect(page.getByText("Which license class do you hold?")).toBeVisible();
      await expectAccessible(page);
      await shot(page, "application-status", info.project.name, colorScheme);

      // An empty answer: nothing is sent, and the summary links to the field.
      await page.getByRole("button", { name: s.send }).click();
      await expect(page.getByRole("link", { name: s.errors.required })).toHaveAttribute("href", "#status-answer");
      expect((await withClub(clubId, (tx) => getApplication(tx, id)))!.status).toBe("needs_information");
      await expectAccessible(page);
      await shot(page, "application-status-error", info.project.name, colorScheme);

      await page.getByLabel(s.answer).fill("General, since 2020.");
      await page.getByRole("button", { name: s.send }).click();
      await expect(page.getByText(s.sent, { exact: true })).toBeVisible();
      await expect(page.getByText(s.statuses.waiting_for_approval)).toBeVisible();
      await expect(page.getByText("General, since 2020.")).toBeVisible();
      await expect(page.getByRole("button", { name: s.send })).toHaveCount(0);
      await expectAccessible(page);
      await shot(page, "application-status-sent", info.project.name, colorScheme);

      const events = await withClub(clubId, (tx) => tx.select().from(applicationEvent).where(eq(applicationEvent.applicationId, id)).orderBy(asc(applicationEvent.createdAt)));
      expect(events.at(-2)).toMatchObject({ actor: "applicant", fromStatus: "needs_information", toStatus: "submitted", message: "General, since 2020.", fromApplicant: true });
      expect(events.at(-1)).toMatchObject({ toStatus: "waiting_for_approval" });
      const audits = await withClub(clubId, (tx) => tx.select().from(auditEntry).where(and(eq(auditEntry.targetId, id), eq(auditEntry.action, "application.status"))));
      expect(audits.some((entry) => entry.actor === "applicant" && (entry.after as { status: string }).status === "submitted")).toBe(true);
    });
  });
}

test("each status is said in plain words: waiting for payment with the amount, approved and not approved", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Reads club data; one project is enough.");
  const unpaid = await seedApplication(`Bo ${run} unpaid`, 2500);
  // Part paid: the page asks for what is still owed.
  await pay(unpaid, 1000);
  // Still unconfirmed after the page stopped reading itself again: it says so, and offers no processor.
  await page.goto(`${await statusPath(unpaid)}&checkout=slow`);
  await expect(page.getByText(s.slowText)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Pay with / })).toHaveCount(0);
  await page.goto(await statusPath(unpaid));
  await expect(page.getByText(fill(s.explanations.waiting_for_payment, { amount: "$15.00" }))).toBeVisible();
  await expect(page.getByText(s.noMessages)).toBeVisible();

  // A payment that approves an automatic type: back from checkout, the page says the membership started.
  const automatic = await withClub(clubId, async (tx) => {
    const typeId = await createMembershipType(tx, "system", {
      name: `Automatic ${run}`,
      priceCents: 1200,
      termMonths: 12,
      renewalModel: "anniversary",
      proration: "none",
      votes: true,
      eligibilityNotes: "",
      householdAllowed: false,
      approvalMode: "automatic",
    });
    const id = await createApplication(tx, "applicant", { membershipTypeId: typeId, name: `Fay ${run} automatic`, email: `applicant-${randomBytes(4).toString("hex")}@example.org` });
    await submitApplication(tx, "applicant", id);
    await routeApplication(tx, "applicant", id);
    return id;
  });
  await pay(automatic, 1200);
  await page.goto(`${await statusPath(automatic)}&checkout=done`);
  await expect(page.getByText(fill(s.paidApproved, { clubName: await clubNameOf(clubId) }))).toBeVisible();

  const approved = await seedApplication(`Cy ${run} approved`);
  await withClub(clubId, (tx) => approveApplication(tx, "system", approved));
  await page.goto(await statusPath(approved));
  await expect(page.getByText(s.statuses.approved, { exact: true })).toBeVisible();

  const rejected = await seedApplication(`Di ${run} rejected`);
  await withClub(clubId, (tx) => changeApplicationStatus(tx, "system", rejected, "rejected", { message: "We only take members who live in the county." }));
  await page.goto(await statusPath(rejected));
  await expect(page.getByText(s.statuses.rejected, { exact: true })).toBeVisible();
  await expect(page.getByText("We only take members who live in the county.")).toBeVisible();
  await expect(page.getByLabel(s.answer)).toHaveCount(0);
  await expectAccessible(page);
});

test("a wrong, missing or borrowed key, an unknown application or a draft gets not found", async ({ page }) => {
  const id = await seedApplication(`Lee ${run} key`);
  const unknown = "00000000-0000-4000-8000-00000000dead";
  expect((await page.goto(`/join/status/${unknown}?key=${applicationStatusKey(clubId, unknown)}`))?.status()).toBe(404);
  const draft = await withClub(clubId, async (tx) => {
    const typeId = await createMembershipType(tx, "system", { name: `Draft ${run}`, priceCents: 0, termMonths: 12, renewalModel: "anniversary", proration: "none", votes: true, eligibilityNotes: "", householdAllowed: false });
    return createApplication(tx, "applicant", { membershipTypeId: typeId, name: `Ivy ${run} draft`, email: "draft@example.org" });
  });
  expect((await page.goto(await statusPath(draft)))?.status()).toBe(404);
  const other = await seedApplication(`Max ${run} other`);
  const otherKey = new URL(await applicationStatusUrl(clubId, other)).searchParams.get("key")!;
  expect((await page.goto(`/join/status/${id}`))?.status()).toBe(404);
  expect((await page.goto(`/join/status/${id}?key=nope`))?.status()).toBe(404);
  expect((await page.goto(`/join/status/${id}?key=${otherKey}`))?.status()).toBe(404);
  expect((await page.goto(`/join/status/not-an-id?key=${otherKey}`))?.status()).toBe(404);
  expect((await page.goto(await statusPath(id)))?.status()).toBe(200);
  // The key is in the address, so the page asks browsers not to pass it on.
  await expect(page.locator('meta[name="referrer"]')).toHaveAttribute("content", "no-referrer");
  // Odd values in the address show the general message rather than breaking the page.
  expect((await page.goto(`${await statusPath(id)}&error=__proto__&sent=1&sent=2`))?.status()).toBe(200);
});

test("an answer posted with a changed key changes nothing", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Changes club data; one project is enough.");
  const id = await seedApplication(`Nell ${run} forged`);
  await withClub(clubId, (tx) => changeApplicationStatus(tx, "system", id, "needs_information", { message: "Which bands?" }));
  await page.goto(await statusPath(id), { waitUntil: "networkidle" });
  await page.locator('input[name="key"]').evaluate((input: HTMLInputElement) => (input.value = "forged"));
  await page.getByLabel(s.answer).fill("HF");
  await page.getByRole("button", { name: s.send }).click();
  await expect(page).toHaveURL(/\/sign-in/);
  expect((await withClub(clubId, (tx) => getApplication(tx, id)))!.status).toBe("needs_information");
});

test("the applicant answers with the keyboard alone", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Changes club data; one project is enough.");
  const id = await seedApplication(`Kai ${run} keyboard`);
  await withClub(clubId, (tx) => changeApplicationStatus(tx, "system", id, "needs_information", { message: "Which bands?" }));
  await page.goto(await statusPath(id), { waitUntil: "networkidle" });
  await page.getByLabel(s.answer).focus();
  await page.keyboard.type("Mostly 2 m.");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: s.send })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText(s.sent, { exact: true })).toBeVisible();
  expect((await withClub(clubId, (tx) => getApplication(tx, id)))!.status).toBe("waiting_for_approval");
});
