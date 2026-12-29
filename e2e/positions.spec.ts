import { randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { addMember, dbToday, ensurePosition, givePosition, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// WCAG 2.2 AA is the floor (ADR 0013).
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const p = messages.positions;
const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, key: string) => values[key]!);

let clubId: string;
// The database outlives a run, so each run's sample people get their own names.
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

// Chooses the new holder and continues to the check-your-answers step.
async function chooseHolder(page: Page, name: string) {
  await page.getByRole("button", { name: new RegExp(p.newHolder) }).click();
  await page.getByRole("option", { name }).click();
  await page.getByRole("button", { name: p.continue }).click();
  await expect(page.getByRole("heading", { level: 2, name: fill(p.step, { step: "2", name: p.stepCheck }) })).toBeVisible();
}

test("moving Treasurer moves the treasurer menus to the new holder", async ({ page, browser }, info) => {
  test.skip(info.project.name !== "desktop", "Changes club data; one project is enough.");
  const treasurer = await ensurePosition(clubId, "Treasurer", "treasurer");
  const oldHolder = await addMember(clubId, undefined, `Avery N0CALL ${run}`);
  const newHolder = await addMember(clubId, undefined, `Blake N0CALL ${run}`);
  await givePosition(clubId, treasurer, oldHolder);

  await signIn(page, await addMember(clubId, "administrator"));
  await page.goto("/admin/positions");
  const row = page.getByRole("row", { name: /^Treasurer/ });
  await expect(row.getByRole("cell", { name: `Avery N0CALL ${run}` })).toBeVisible();
  await row.getByRole("link", { name: fill(p.moveLabel, { position: "Treasurer" }) }).click();
  await chooseHolder(page, `Blake N0CALL ${run}`);
  await expect(page.getByText(`Avery N0CALL ${run}`)).toBeVisible();
  await page.getByRole("button", { name: p.move }).click();

  const done = page.getByRole("status").filter({ hasText: `Blake N0CALL ${run} holds Treasurer from` });
  await expect(done).toBeVisible();
  await expect(done).toContainText(`Avery N0CALL ${run} held it through`);
  await expect(page.getByRole("row", { name: /^Treasurer/ }).getByRole("cell", { name: `Blake N0CALL ${run}` })).toBeVisible();
  await expectAccessible(page);

  // The new holder now has the treasurer's menus and the old one has lost them.
  const asNew = await browser.newPage();
  await signIn(asNew, newHolder);
  await expect(asNew.getByRole("link", { name: messages.nav.admin, includeHidden: true })).toBeAttached();
  expect((await asNew.goto("/admin"))?.status()).toBe(200);
  const asOld = await browser.newPage();
  await signIn(asOld, oldHolder);
  await expect(asOld.getByRole("link", { name: messages.nav.dashboard, includeHidden: true }).first()).toBeAttached();
  await expect(asOld.getByRole("link", { name: messages.nav.admin, includeHidden: true })).toHaveCount(0);
  expect((await asOld.goto("/admin"))?.status()).toBe(404);
});

// One position per project and theme, so the tests can run side by side.
const sampleNames: Record<string, string> = {
  "desktop-light": "Secretary",
  "desktop-dark": "Vice President",
  "phone-light": "Station Trustee",
  "phone-dark": "Net Manager",
};

// The move test's own positions, so it doesn't race the list test above.
const moveNames: Record<string, string> = {
  "desktop-light": "Field Day Chair",
  "desktop-dark": "Education Officer",
  "phone-light": "Public Information Officer",
  "phone-dark": "Contest Manager",
};

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`positions screen, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("an administrator sees each position's holder and term start, or Vacant", async ({ page }, info) => {
      const name = sampleNames[`${info.project.name}-${colorScheme}`]!;
      const id = await ensurePosition(clubId, name);
      const holder = `Casey ${run} ${name}`;
      await givePosition(clubId, id, await addMember(clubId, undefined, holder));
      await ensurePosition(clubId, "Historian");

      await signIn(page, await addMember(clubId, "administrator"));
      await expect(page.getByRole("link", { name: messages.nav.positions, includeHidden: true })).toBeAttached();
      await page.goto("/admin/positions");
      await expect(page.getByRole("heading", { level: 1, name: p.title })).toBeVisible();
      await expect(page.getByText(/\d+ positions, \d+ vacant\./)).toBeVisible();
      for (const column of [p.position, p.holder, p.started]) await expect(page.getByRole("columnheader", { name: column, exact: true })).toBeVisible();
      const row = page.getByRole("row", { name: new RegExp(`^${name}`) });
      await expect(row.getByRole("cell", { name: holder })).toBeVisible();
      await expect(row.getByRole("cell", { name: /^[A-Z][a-z]+ \d{1,2}, \d{4}$/ })).toBeVisible();
      await expect(page.getByRole("row", { name: /^Historian/ }).getByRole("cell", { name: p.vacant })).toBeVisible();
      await expect(page.getByText(p.readOnly)).toHaveCount(0);
      await expectAccessible(page);
      await shot(page, "positions", info.project.name, colorScheme);
    });

    test("every step of a move, its errors and its result", async ({ page }, info) => {
      const name = moveNames[`${info.project.name}-${colorScheme}`]!;
      const id = await ensurePosition(clubId, name);
      const holder = `Casey ${run} ${name}`;
      const next = `Drew ${run} ${name}`;
      await givePosition(clubId, id, await addMember(clubId, undefined, holder));
      await addMember(clubId, undefined, next);
      await signIn(page, await addMember(clubId, "administrator"));
      await page.goto("/admin/positions");
      await page.getByRole("row", { name: new RegExp(`^${name}`) }).getByRole("link", { name: fill(p.moveLabel, { position: name }) }).click();
      await expect(page.getByRole("heading", { level: 1, name: fill(p.moveTitle, { position: name }) })).toBeVisible();
      await expect(page.getByRole("heading", { level: 2, name: fill(p.step, { step: "1", name: p.stepChoose }) })).toBeVisible();
      await expect(page.getByRole("listitem").filter({ hasText: p.stepChoose })).toHaveAttribute("aria-current", "step");
      await expect(page.getByLabel(p.date)).toHaveValue(await dbToday(clubId));
      await page.getByRole("button", { name: new RegExp(p.newHolder) }).click();
      await expect(page.getByRole("option", { name: next })).toBeVisible();
      await expect(page.getByRole("option", { name: holder })).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expectAccessible(page);
      await shot(page, "positions-move", info.project.name, colorScheme);

      // Continuing with no new holder and a date before the term started shows both errors.
      await page.getByLabel(p.date).fill("2000-01-01");
      await page.getByRole("button", { name: p.continue }).click();
      const problems = page.getByRole("alert").filter({ hasText: "Fix these to continue" });
      await expect(problems).toContainText(p.errorPerson);
      await expect(problems).toContainText(/or later/);
      await expect(problems.locator("..")).toBeFocused();
      // Each message is also under its field, and the summary's links go to the fields.
      await expect(page.locator(".ma-error").filter({ hasText: p.errorPerson })).toBeVisible();
      await expect(page.locator(".ma-error").filter({ hasText: /or later/ })).toBeVisible();
      await problems.getByRole("link", { name: /or later/ }).click();
      await expect(page.getByLabel(p.date)).toBeFocused();
      await expectAccessible(page);
      await shot(page, "positions-move-error", info.project.name, colorScheme);

      await page.goto(`/admin/positions/${id}/move`);
      await chooseHolder(page, next);
      for (const answer of [p.position, p.currentHolder, p.newHolder, p.date]) {
        await expect(page.getByRole("term").filter({ hasText: answer })).toBeVisible();
      }
      await expect(page.getByRole("link", { name: fill(p.changeLabel, { answer: p.newHolder.toLowerCase() }) })).toBeVisible();
      await expectAccessible(page);
      await shot(page, "positions-move-check", info.project.name, colorScheme);

      // Change goes back to step 1 with the answers kept.
      await page.getByRole("link", { name: fill(p.changeLabel, { answer: p.date.toLowerCase() }) }).click();
      await expect(page.getByRole("button", { name: new RegExp(next) })).toBeVisible();
      await page.getByRole("button", { name: p.continue }).click();
      await page.getByRole("button", { name: p.move }).click();
      const done = page.getByRole("status").filter({ hasText: `${next} holds ${name} from` });
      await expect(done).toBeVisible();
      await expect(done.locator("..")).toBeFocused();
      await expect(page).toHaveURL(/\/admin\/positions$/);
      await expectAccessible(page);
      await shot(page, "positions-moved", info.project.name, colorScheme);
    });

    test("a move that no longer fits says nothing changed", async ({ page }, info) => {
      test.skip(info.project.name !== "desktop" || colorScheme !== "light", "One run is enough.");
      const id = await ensurePosition(clubId, "Webmaster");
      const next = await addMember(clubId, undefined, `Emery ${run}`);
      await signIn(page, await addMember(clubId, "administrator"));
      await page.goto(`/admin/positions/${id}/move`);
      await chooseHolder(page, `Emery ${run}`);
      // Someone else gives Emery the position first, so this move fails.
      await givePosition(clubId, id, next);
      await page.getByRole("button", { name: p.move }).click();
      await expect(page.getByRole("alert").filter({ hasText: p.failed })).toContainText(p.failedFix);
      await expectAccessible(page);
    });

    test("an officer without admin.positions sees the list read-only", async ({ page }) => {
      const id = await ensurePosition(clubId, "Historian");
      await signIn(page, await addMember(clubId, "treasurer"));
      await page.goto("/admin/positions");
      await expect(page.getByText(p.readOnly)).toBeVisible();
      await expect(page.getByRole("link", { name: /^Move position/ })).toHaveCount(0);
      await expectAccessible(page);
      expect((await page.goto(`/admin/positions/${id}/move`))?.status()).toBe(404);
    });

    test("a member gets no positions menu item and no positions page", async ({ page }) => {
      await signIn(page, await addMember(clubId, "member"));
      await expect(page.getByRole("link", { name: messages.nav.dashboard, includeHidden: true }).first()).toBeAttached();
      await expect(page.getByRole("link", { name: messages.nav.positions, includeHidden: true })).toHaveCount(0);
      expect((await page.goto("/admin/positions"))?.status()).toBe(404);
    });
  });
}
