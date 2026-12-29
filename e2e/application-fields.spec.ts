import { randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { addMember, addMembershipType, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// WCAG 2.2 AA is the floor (ADR 0013).
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const f = messages.applicationFields;
const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, key: string) => values[key]!);

let clubId: string;
// The database outlives a run, so each run's sample types get their own names.
const run = randomBytes(2).toString("hex").toUpperCase();

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
});

async function expectAccessible(page: Page) {
  // A cancelled animation (the dialog's entrance, replaced as it settles) rejects finished; it has ended all the same.
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
  const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
  expect(results.violations).toEqual([]);
}

const shot = (page: Page, screen: string, project: string, theme: string) =>
  page.screenshot({ path: `screenshots/${screen}-${project}-${theme}.png`, fullPage: true });

async function openType(page: Page, typeName: string) {
  await page.goto("/admin/application-fields");
  await page.getByRole("navigation", { name: f.chooseType }).getByRole("link", { name: typeName }).click();
  await expect(page.getByRole("heading", { level: 2, name: fill(f.questionsFor, { type: typeName }) })).toBeVisible();
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`application questions screen, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("a membership manager adds, edits, moves and retires questions", async ({ page }, info) => {
      const typeName = `Sample ${run} ${info.project.name} ${colorScheme}`;
      await addMembershipType(clubId, { name: typeName });
      await signIn(page, await addMember(clubId, "membershipManager"));
      await expect(page.getByRole("link", { name: messages.nav.applicationFields, includeHidden: true })).toBeAttached();
      await openType(page, typeName);
      await expect(page.getByText(f.empty)).toBeVisible();
      await expectAccessible(page);
      await shot(page, "application-fields-empty", info.project.name, colorScheme);

      // A choice question: errors first, then saved.
      await page.getByRole("button", { name: new RegExp(f.kind) }).click();
      await page.getByRole("option", { name: f.kinds.choice }).click();
      await page.getByRole("textbox", { name: fill(f.choice, { number: "1" }), exact: true }).fill("2 m");
      await page.getByRole("button", { name: f.add }).click();
      await expect(page.getByText(f.errors.labelRequired).first()).toBeVisible();
      await page.getByRole("textbox", { name: f.label, exact: true }).fill("Which band do you use most?");
      await page.getByRole("button", { name: f.add }).click();
      await expect(page.getByText(f.errors.choicesLength).first()).toBeVisible();
      await expectAccessible(page);
      await shot(page, "application-fields-error", info.project.name, colorScheme);
      await page.getByRole("textbox", { name: fill(f.choice, { number: "2" }), exact: true }).fill("HF");
      await page.getByRole("button", { name: f.addChoice }).click();
      await expect(page.getByRole("textbox", { name: fill(f.choice, { number: "3" }), exact: true })).toBeFocused();
      await page.getByRole("textbox", { name: fill(f.choice, { number: "3" }), exact: true }).fill("70 cm");
      await page.getByText(f.requiredCheck).click();
      await page.getByRole("button", { name: f.add }).click();
      await expect(page.getByRole("status").or(page.getByRole("alert")).filter({ hasText: f.added }).first()).toBeVisible();
      await expect(page.getByText(fill(f.choicesList, { choices: "2 m, HF, 70 cm" }))).toBeVisible();

      // A second question goes last, then moves to the top.
      await expect(page.getByRole("textbox", { name: f.label, exact: true })).toHaveValue("");
      await page.getByRole("textbox", { name: f.label, exact: true }).fill("How did you hear about the club?");
      await page.getByRole("button", { name: f.add }).click();
      await expect(page.getByText(f.added)).toBeVisible();
      const items = page.getByRole("list").filter({ hasText: "Which band" }).getByRole("listitem");
      await expect(items.nth(1)).toContainText("How did you hear about the club?");
      await page.getByRole("button", { name: fill(f.moveUpLabel, { label: "How did you hear about the club?" }) }).click();
      await expect(page.getByText(f.moved)).toBeVisible();
      await expect(items.nth(0)).toContainText("How did you hear about the club?");
      await expectAccessible(page);
      await shot(page, "application-fields", info.project.name, colorScheme);

      // Editing keeps the kind and the saved choices.
      await page.getByRole("link", { name: fill(f.editLabel, { label: "Which band do you use most?" }) }).click();
      await expect(page.getByRole("heading", { level: 2, name: fill(f.editTitle, { label: "Which band do you use most?" }) })).toBeVisible();
      await expect(page.getByText(f.kindFixed)).toBeVisible();
      await expect(page.getByRole("textbox", { name: fill(f.choice, { number: "1" }), exact: true })).toHaveAttribute("readonly", "");
      await page.getByRole("textbox", { name: f.label, exact: true }).fill("Which band do you use?");
      await page.getByRole("button", { name: f.save }).click();
      await expect(page.getByText(f.changed)).toBeVisible();
      await expect(page.getByText("Which band do you use?")).toBeVisible();

      // Retiring asks first and names the question.
      await page.getByRole("button", { name: fill(f.retireLabel, { label: "Which band do you use?" }) }).click();
      const dialog = page.getByRole("alertdialog", { name: fill(f.retireTitle, { label: "Which band do you use?" }) });
      await expect(dialog).toBeVisible();
      await expectAccessible(page);
      await dialog.getByRole("button", { name: f.retireConfirm }).click();
      await expect(page.getByText(f.retired)).toBeVisible();
      await expect(page.getByText("Which band do you use?")).toHaveCount(0);
    });
  });
}

test("someone without membership.manage gets not found", async ({ page }) => {
  await signIn(page, await addMember(clubId, "treasurer"));
  const response = await page.goto("/admin/application-fields");
  expect(response?.status()).toBe(404);
});

test("works by keyboard alone", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "One project is enough for the keyboard path.");
  const typeName = `Keyboard ${run}`;
  await addMembershipType(clubId, { name: typeName });
  await signIn(page, await addMember(clubId, "membershipManager"));
  await openType(page, typeName);

  // The kind of answer, by keyboard: open the list, pick Yes or no.
  await page.getByRole("button", { name: new RegExp(f.kind) }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("option", { name: f.kinds.text })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: new RegExp(f.kind) })).toContainText(f.kinds.yes_no);
  await page.getByRole("textbox", { name: f.label, exact: true }).focus();
  await page.keyboard.type("Are you an ARRL member?");
  await page.keyboard.press("Enter");
  await expect(page.getByText(f.added)).toBeVisible();
  await expect(page.getByText(`${f.kinds.yes_no} · ${f.optional}`)).toBeVisible();

  // Edit moves to the form; retire asks, Escape keeps the question, Enter on the confirm button retires it.
  await page.getByRole("link", { name: fill(f.editLabel, { label: "Are you an ARRL member?" }) }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 2, name: fill(f.editTitle, { label: "Are you an ARRL member?" }) })).toBeVisible();
  await page.getByRole("button", { name: fill(f.retireLabel, { label: "Are you an ARRL member?" }) }).focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByRole("button", { name: f.cancel })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: fill(f.retireLabel, { label: "Are you an ARRL member?" }) })).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: f.retireConfirm })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText(f.retired)).toBeVisible();
  await expect(page.getByText(f.empty)).toBeVisible();
});
