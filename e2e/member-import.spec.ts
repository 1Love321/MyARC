import { randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { withClub } from "../src/db/index.ts";
import { createMemberImport, getMemberImport, listImportMappings } from "../src/lib/membership/index.ts";
import { addMember, personIdOf, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// WCAG 2.2 AA is the floor (ADR 0013).
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const m = messages.memberImport;
const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key]));

let clubId: string;
// The database outlives a run, so each run's sample people and matchings get their own names.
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

/** The select whose label is exactly this text. */
const select = (page: Page, label: string) => page.locator(".ma-select", { has: page.getByText(label, { exact: true }) }).getByRole("button");

async function choose(page: Page, label: string, option: string) {
  await select(page, label).click();
  // A column's option also shows its first value, so match the start of the name.
  await page.getByRole("option", { name: new RegExp(`^${option.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) }).click();
}

const csv = (tag: string) =>
  [
    "Full Name,E-mail,Call,Member Type,Join Date,Expires,Family ID,Relationship",
    `Avery ${tag},avery@example.org,N0CALL,Family,1/1/2030,12/31/2030,F1,Primary`,
    `Blake ${tag},,,Family,1/1/2030,12/31/2030,F1,Spouse or partner`,
  ].join("\r\n");

async function upload(page: Page, name: string, text: string) {
  await page.locator('input[type="file"]').setInputFiles({ name, mimeType: "text/csv", buffer: Buffer.from(text) });
  await expect(page.getByRole("status").filter({ hasText: fill(m.chosen, { name }) })).toBeVisible();
  await page.getByRole("button", { name: m.upload }).click();
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`member import, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("the membership manager uploads a file, sees the columns matched, and saves the matching", async ({ page }, info) => {
      const tag = `${run} ${info.project.name} ${colorScheme}`;
      await signIn(page, await addMember(clubId, "membershipManager"));
      await page.goto("/membership/import");
      await expect(page.getByRole("heading", { level: 1, name: m.title })).toBeVisible();
      await expect(page.getByRole("heading", { level: 2, name: fill(m.step, { step: 1, name: m.steps.upload }) })).toBeVisible();
      await expect(page.getByRole("list", { name: m.stepsLabel }).locator('[aria-current="step"]')).toHaveText(m.steps.upload);
      await expectAccessible(page);
      await shot(page, "member-import-upload", info.project.name, colorScheme);

      // No file, then a file that can't be read: each says how to fix it, and nothing is saved.
      await page.getByRole("button", { name: m.upload }).click();
      await expect(page.locator("#file-error")).toHaveText(m.noFile);
      await page.locator('input[type="file"]').setInputFiles({ name: "roster.xlsx", mimeType: "application/vnd.ms-excel", buffer: Buffer.from("504b0304", "hex") });
      await page.getByRole("button", { name: m.upload }).click();
      await expect(page.locator("#file-error")).toHaveText(m.fileErrors.notCsv);
      // Named .csv but a spreadsheet inside: the server refuses it.
      await upload(page, "roster.csv", Buffer.from("504b030414000600", "hex").toString("latin1"));
      await expect(page.locator("#file-error")).toHaveText(m.fileErrors.notCsv);
      await page.locator('input[type="file"]').setInputFiles({ name: "big.csv", mimeType: "text/csv", buffer: Buffer.alloc(2 * 1024 * 1024 + 1, "a") });
      await page.getByRole("button", { name: m.upload }).click();
      await expect(page.locator("#file-error")).toHaveText(m.fileErrors.tooBig);
      await page.locator('input[type="file"]').setInputFiles({ name: "empty.csv", mimeType: "text/csv", buffer: Buffer.alloc(0) });
      await page.getByRole("button", { name: m.upload }).click();
      await expect(page.locator("#file-error")).toHaveText(m.fileErrors.empty);
      await upload(page, "broken.csv", 'Name\n"never closed');
      await expect(page.locator(".ma-alert")).toContainText(m.uploadFailed);
      await expect(page.locator("#file-error")).toHaveText(fill(m.fileErrors.unclosedQuote, { line: 2 }));
      await expectAccessible(page);
      await shot(page, "member-import-upload-error", info.project.name, colorScheme);

      await upload(page, `roster ${tag}.csv`, csv(tag));
      await page.waitForURL(/\/membership\/import\/[0-9a-f-]{36}$/);
      const importId = page.url().split("/").pop()!;
      await expect(page.getByRole("heading", { level: 2, name: fill(m.step, { step: 2, name: m.steps.match }) })).toBeVisible();
      // Usual column names are already matched, with the column's first value as an example.
      await expect(select(page, m.fields.name)).toContainText("Full Name");
      await expect(select(page, m.fields.callSign)).toContainText("Call");
      await expect(select(page, m.fields.householdRule)).toContainText("Relationship");
      await expect(select(page, m.fields.name)).toContainText(`Avery ${tag}`);
      await expect(page.getByRole("status").filter({ hasText: m.allImported })).toBeVisible();
      await expect(select(page, m.fields.status)).toContainText(m.notInFile);
      await expect(page.getByText(m.dateHelp).first()).toBeVisible();
      await expect(page.getByText(m.membershipTypeHelp)).toBeVisible();
      // One column for two fields is pointed out.
      await choose(page, m.fields.licenseExpiresOn, "Expires");
      await expect(page.getByText(fill(m.alsoChosen, { fields: m.fields.endDate }))).toBeVisible();
      await choose(page, m.fields.licenseExpiresOn, m.notInFile);
      await expectAccessible(page);
      await shot(page, "member-import-match", info.project.name, colorScheme);

      // Without a column for Name the matching is refused.
      await choose(page, m.fields.name, m.notInFile);
      await expect(page.getByRole("status").filter({ hasText: "Full Name" })).toBeVisible();
      await page.getByRole("button", { name: m.preview }).click();
      await expect(page.locator(".ma-alert")).toContainText(m.matchErrors.mapping);
      await expectAccessible(page);
      expect((await withClub(clubId, (tx) => getMemberImport(tx, importId)))!.mapping).toEqual({});

      await choose(page, m.fields.name, "Full Name");
      await page.getByLabel(m.saveAs).fill(`Old system ${tag}`);
      await page.getByRole("button", { name: m.preview }).click();
      await page.waitForURL(`**/membership/import/${importId}/preview`);
      const saved = await withClub(clubId, (tx) => getMemberImport(tx, importId));
      expect(saved!.mapping).toMatchObject({ name: "Full Name", email: "E-mail", callSign: "Call", membershipType: "Member Type", household: "Family ID" });
      const mappings = await withClub(clubId, (tx) => listImportMappings(tx));
      expect(mappings.find((mapping) => mapping.name === `Old system ${tag}`)?.mapping).toEqual(saved!.mapping);

      // The saved matching is offered on the next file, and choosing it fills the selects.
      await page.goto("/membership/import");
      await expect(page.getByRole("link", { name: fill(m.open, { name: `roster ${tag}.csv` }) })).toBeVisible();
      await upload(page, `second ${tag}.csv`, csv(tag).replace("Full Name", "Member"));
      await page.waitForURL(/\/membership\/import\/[0-9a-f-]{36}$/);
      await expect(select(page, m.fields.name)).toContainText(m.notInFile);
      await choose(page, m.useSaved, `Old system ${tag}`);
      // The saved matching names "Full Name", which this file doesn't have; the others are filled, and it says so.
      await expect(page.getByText(new RegExp(`Using Old system ${tag}\\. 1 of its columns isn’t in this file: Full Name`))).toBeVisible();
      await expect(select(page, m.fields.callSign)).toContainText("Call");
      await expect(select(page, m.fields.name)).toContainText(m.notInFile);
    });
  });
}

test("someone without membership.manage gets not found on the wizard's pages", async ({ page }) => {
  // A real import of the club, so only the permission check can answer not found.
  const manager = await personIdOf(clubId, await addMember(clubId, "membershipManager"));
  const realId = await withClub(clubId, (tx) => createMemberImport(tx, manager, "real.csv", Buffer.from("Name\nSam Sample\n")));
  await signIn(page, await addMember(clubId));
  expect((await page.goto(`/membership/import/${realId}`))!.status()).toBe(404);
  expect((await page.goto("/membership/import"))!.status()).toBe(404);
  expect((await page.goto("/membership/import/00000000-0000-4000-8000-000000000000"))!.status()).toBe(404);
});
