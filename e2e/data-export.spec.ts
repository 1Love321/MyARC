import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import { and, eq, inArray } from "drizzle-orm";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { auditEntry, withClub } from "../src/db/index.ts";
import { registerHandler, stopJobs } from "../src/lib/jobs/index.ts";
import { EXPORT_JOB, EXPORT_RETRY, exportJob } from "../src/worker/jobs/export.ts";
import { addMember, personIdOf, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// Data export (docs/specs/data-export.md). WCAG 2.2 AA is the floor (ADR 0013).
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const d = messages.dataExport;
const PATH = "/admin/export";

let clubId: string;
const startButton = (page: Page) => page.getByRole("button", { name: new RegExp(`^(${d.start}|${d.startAgain})$`) });

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
});

// The mouse moves off any button and transitions finish first, so axe never measures a hover blend.
async function expectAccessible(page: Page) {
  await page.mouse.move(0, 0);
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
  const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
  expect(results.violations).toEqual([]);
}

const shot = (page: Page, screen: string, project: string, theme: string) =>
  page.screenshot({ path: `screenshots/${screen}-${project}-${theme}.png`, fullPage: true });

test("a treasurer gets no export menu item, no page and no download", async ({ page }) => {
  await signIn(page, await addMember(clubId, "treasurer"));
  await expect(page.getByRole("link", { name: messages.nav.export, includeHidden: true })).toHaveCount(0);
  expect((await page.goto(PATH))?.status()).toBe(404);
  expect((await page.request.get(`${PATH}/download`)).status()).toBe(404);
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`an administrator opens the export page, ${colorScheme} theme`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme });
    await signIn(page, await addMember(clubId, "administrator"));
    await expect(page.getByRole("link", { name: messages.nav.export, includeHidden: true }).first()).toHaveAttribute("href", PATH);
    await page.goto(PATH);
    await expect(page.getByRole("heading", { level: 1, name: d.title })).toBeVisible();
    // Which start button shows depends on whether another test's export has finished.
    await expect(startButton(page)).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: d.latestTitle })).toBeVisible();
    await expectAccessible(page);
    await shot(page, "data-export", info.project.name, colorScheme);
  });
}

test("starting an export, following its status and downloading the zip", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Runs the export job; one project is enough.");
  const email = await addMember(clubId, "administrator");
  await signIn(page, email);
  await page.goto(PATH);
  // An earlier try may have left a finished export behind.
  await startButton(page).click();
  await expect(page.getByText(d.started)).toBeVisible();
  await expect(page.getByRole("status").getByText(d.status.created)).toBeVisible();
  // One export at a time: while it waits, starting another is unavailable and says why.
  await expect(page.getByRole("button", { name: d.start })).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByText(d.busy)).toBeVisible();
  await expectAccessible(page);
  await shot(page, "data-export-waiting", info.project.name, "light");

  // This test stands in for the worker, which end-to-end runs don't start.
  await registerHandler(EXPORT_JOB, exportJob, EXPORT_RETRY);
  try {
    await expect(page.getByRole("status").getByText(d.status.completed)).toBeVisible({ timeout: 30_000 });
  } finally {
    await stopJobs();
  }
  const link = page.getByRole("link", { name: d.download });
  await expect(page.getByRole("button", { name: d.startAgain })).toBeVisible();
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(link).toBeVisible();
    await expectAccessible(page);
    await shot(page, "data-export-ready", info.project.name, colorScheme);
  }
  const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
  expect(download.suggestedFilename()).toMatch(/^myarc-export-\d{4}-\d{2}-\d{2}\.zip$/);
  const bytes = readFileSync((await download.path())!);
  expect(bytes.subarray(0, 4).toString("latin1")).toBe("PK\u0003\u0004");

  // Starting and downloading are both in the audit log, as the administrator who did them.
  const actor = await personIdOf(clubId, email);
  const actions = await withClub(clubId, (tx) =>
    tx
      .select({ action: auditEntry.action })
      .from(auditEntry)
      .where(and(eq(auditEntry.clubId, clubId), eq(auditEntry.actor, actor), inArray(auditEntry.action, ["export.start", "export.download"]))),
  );
  expect(actions.map((a) => a.action).sort()).toEqual(["export.download", "export.start"]);
});
