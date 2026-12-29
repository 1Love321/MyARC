import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { enqueue, listJobs, registerHandler, startJobs, stopJobs } from "../src/lib/jobs/index.ts";
import { addMember, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// WCAG 2.2 AA is the floor (ADR 0013).
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const j = messages.jobs;

// This test process runs the worker for its own sample jobs, so the page shows real queue state.
// Jobs named `name` always fail; jobs named `retried` fail until `succeed` is set, by the retry test only.
const name = `sample.${randomUUID().slice(0, 8)}`;
const retried = `${name}.retried`;
let succeed = false;
let clubId: string;
const failure = "Sample failure: the relay at mail.example.org refused the connection";

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
  await startJobs({ worker: true, pollingIntervalSeconds: 0.5 });
  await registerHandler(
    name,
    async () => {
      throw new Error(failure);
    },
    { limit: 0 },
  );
  await registerHandler(
    retried,
    async () => {
      if (!succeed) throw new Error(failure);
    },
    { limit: 0 },
  );
});

test.afterAll(async () => {
  await stopJobs();
});

async function failedJob(jobName = name): Promise<string> {
  const id = await enqueue(clubId, jobName, {});
  await expect.poll(async () => (await listJobs(clubId)).find((job) => job.id === id)?.state, { timeout: 20_000 }).toBe("failed");
  return id;
}

async function expectAccessible(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
  const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
  expect(results.violations).toEqual([]);
}

const shot = (page: Page, screen: string, project: string, theme: string) =>
  page.screenshot({ path: `screenshots/${screen}-${project}-${theme}.png`, fullPage: true });

test("sends a signed-out visitor to the sign-in page, and a member gets not found", async ({ page }) => {
  await page.goto("/admin/jobs");
  await expect(page).toHaveURL(/\/sign-in$/);
  await signIn(page, await addMember(clubId, "member"));
  await expect(page.getByRole("link", { name: messages.nav.jobs, includeHidden: true })).toHaveCount(0);
  expect((await page.goto("/admin/jobs"))?.status()).toBe(404);
});

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`jobs page, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("an administrator sees a failed job with its error, filters by state, and sees the retry result", async ({ page }, info) => {
      await failedJob();
      await signIn(page, await addMember(clubId, "administrator"));
      await page.getByRole("link", { name: messages.nav.jobs, includeHidden: true }).first().dispatchEvent("click");
      await expect(page.getByRole("heading", { level: 1, name: j.title })).toBeVisible();
      const row = page.getByRole("row").filter({ hasText: name }).first();
      await expect(row.getByText(j.states.failed)).toBeVisible();
      await expect(row.getByText(/Sample failure/)).toBeVisible();
      await expect(row.getByRole("button", { name: j.retry })).toBeVisible();
      await expect(page.getByText(/jobs? (is|are) listed, newest first/)).toBeVisible();
      await expectAccessible(page);
      await shot(page, "admin-jobs", info.project.name, colorScheme);

      await page.goto("/admin/jobs?state=cancelled");
      await expect(page.getByText(j.emptyFiltered)).toBeVisible();
      await expectAccessible(page);
      await shot(page, "admin-jobs-empty", info.project.name, colorScheme);

      await page.goto("/admin/jobs?state=failed&retried=1");
      await expect(page.getByRole("status").filter({ hasText: j.retried })).toBeVisible();
      await expectAccessible(page);
      await shot(page, "admin-jobs-retried", info.project.name, colorScheme);
      await expect(page).toHaveURL(/\/admin\/jobs\?state=failed$/);

      await page.goto("/admin/jobs?error=1");
      await expect(page.getByRole("alert").filter({ hasText: j.notRetried })).toBeVisible();
      await expectAccessible(page);
      await shot(page, "admin-jobs-error", info.project.name, colorScheme);
    });

    test("a treasurer sees the jobs without a retry button", async ({ page }) => {
      await failedJob();
      await signIn(page, await addMember(clubId, "treasurer"));
      await page.goto("/admin/jobs?state=failed");
      await expect(page.getByRole("row").filter({ hasText: name }).first()).toBeVisible();
      await expect(page.getByRole("button", { name: j.retry })).toHaveCount(0);
      await expect(page.getByText(j.readOnly)).toBeVisible();
      await expectAccessible(page);
    });
  });
}

test("a job fails, shows its error, is retried from the page and completes", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Changes queue state; one project is enough.");
  const id = await failedJob(retried);
  await signIn(page, await addMember(clubId, "administrator"));
  await page.goto("/admin/jobs");
  // The filter submits with GET, so the state is in the address.
  await page.getByRole("button", { name: new RegExp(j.stateLabel) }).click();
  await page.getByRole("option", { name: j.states.failed }).click();
  await page.getByRole("button", { name: j.filter }).click();
  await expect(page).toHaveURL(/state=failed/);
  await expect(page.getByRole("button", { name: new RegExp(j.stateLabel) })).toContainText(j.states.failed);
  const row = page.getByRole("row").filter({ has: page.locator(`[data-job="${id}"]`) });
  await expect(row.getByText(/Sample failure/)).toBeVisible();

  succeed = true;
  await row.getByRole("button", { name: j.retry }).click();
  await expect(page.getByRole("status").filter({ hasText: j.retried })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: j.retried }).locator("..")).toBeFocused();
  // The filter survives the retry.
  await expect(page).toHaveURL(/\/admin\/jobs\?state=failed$/);
  await expectAccessible(page);

  await expect
    .poll(
      async () => {
        await page.goto("/admin/jobs?state=completed");
        return page.locator(`[data-job="${id}"]`).count();
      },
      { timeout: 20_000 },
    )
    .toBe(1);
  await expect(page.getByRole("row").filter({ has: page.locator(`[data-job="${id}"]`) }).getByText(j.states.completed)).toBeVisible();
  await expectAccessible(page);
});
