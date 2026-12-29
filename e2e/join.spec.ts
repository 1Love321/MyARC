import { randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { addFccLicense, addMembershipType, applicationsFrom, clubNameOf, seedClub } from "./support/seed.ts";

// WCAG 2.2 AA is the floor (ADR 0013).
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const j = messages.join;
const escaped = (text: string) => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, key: string) => values[key]!);

let clubId: string;
let clubName: string;
// The database outlives a run, so each run's sample types and addresses get their own names.
const run = randomBytes(2).toString("hex").toUpperCase();

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
  clubName = await clubNameOf(clubId);
  // Made-up licenses only: N0CALL is the project's sample call sign.
  await addFccLicense("N0CALL", "Pat Q Sample", "G", "2034-05-01");
});

async function expectAccessible(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
  expect(results.violations).toEqual([]);
}

const shot = (page: Page, screen: string, project: string, theme: string) =>
  page.screenshot({ path: `screenshots/${screen}-${project}-${theme}.png`, fullPage: true });

const continueButton = (page: Page) => page.getByRole("button", { name: j.continue });

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`join page, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("a visitor applies by keyboard alone", async ({ page }, info) => {
      const typeName = `Join ${run} ${info.project.name} ${colorScheme}`;
      await addMembershipType(clubId, { name: typeName, priceCents: 2500, eligibilityNotes: "Anyone interested in radio." });
      await addMembershipType(clubId, { name: `${typeName} retired`, retired: true });
      const email = `join-${run}-${info.project.name}-${colorScheme}@example.org`.toLowerCase();
      // Each test has its own address, so the per-address limit never counts another test's applications.
      await page.context().setExtraHTTPHeaders({ "x-forwarded-for": `198.51.100.${(colorScheme === "light" ? 10 : 20) + (info.project.name === "phone" ? 1 : 0)}` });

      await page.goto("/join");
      // The form is a client component: wait until it can take a press.
      await page.waitForLoadState("networkidle");
      await expect(page).toHaveTitle(fill(j.pageTitle, { clubName }));
      // The club's branding, as on the sign-in page.
      await expect(page.getByRole("banner").getByText(clubName)).toBeVisible();
      await expect(page.getByRole("heading", { level: 1, name: j.steps.type })).toBeVisible();
      await expect(page.getByText(fill(j.progress, { step: "1", total: "3" }))).toBeVisible();

      // Continue without a choice: the summary and the group name the problem.
      await continueButton(page).press("Enter");
      await expect(page.getByRole("alert").getByText(j.errors.type)).toBeVisible();
      await expect(page.getByRole("radiogroup", { name: j.type })).toHaveAttribute("aria-invalid", "true");
      await expectAccessible(page);

      // Each offered type shows its price, term and who can apply; a retired one isn't listed.
      const option = page.getByRole("radio", { name: escaped(typeName) });
      await expect(option).toHaveAccessibleName(`${typeName} $25.00. Calendar year. Who can apply: Anyone interested in radio.`);
      await expect(page.getByRole("radio", { name: escaped(`${typeName} retired`) })).toHaveCount(0);
      // By keyboard alone: Tab into the group, arrow to the type.
      await continueButton(page).focus();
      await page.keyboard.press("Shift+Tab");
      for (let i = 0; i < 100 && !(await option.isChecked()); i++) await page.keyboard.press("ArrowDown");
      await expect(option).toBeChecked();
      await expect(page.getByRole("radiogroup", { name: j.type })).not.toHaveAttribute("aria-invalid", "true");
      await expectAccessible(page);
      await shot(page, "join-type", info.project.name, colorScheme);
      await continueButton(page).press("Enter");

      // Details: errors next to their fields, then fixed. Nothing asks for a date of birth.
      await expect(page.getByRole("heading", { level: 1, name: j.steps.details })).toBeFocused();
      await expect(page.getByText(/birth/i)).toHaveCount(0);
      await page.getByRole("textbox", { name: j.callSign }).fill("n0 call");
      await continueButton(page).press("Enter");
      await expect(page.getByRole("textbox", { name: j.callSign })).toHaveAttribute("aria-invalid", "true");
      await expect(page.getByRole("textbox", { name: j.name, exact: true })).toHaveAttribute("aria-invalid", "true");
      await expectAccessible(page);
      await page.getByRole("textbox", { name: j.callSign }).fill("n0call");
      await page.getByRole("textbox", { name: j.name, exact: true }).fill("Pat Sample");
      await page.getByRole("textbox", { name: j.email }).fill(email);
      await page.getByRole("textbox", { name: j.licenseExpiresOn }).fill("2034-05-01");
      // The license class by keyboard: open the list, pick General.
      await page.getByRole("button", { name: escaped(j.licenseClass) }).focus();
      await page.keyboard.press("Enter");
      await page.getByRole("option", { name: "General" }).focus();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("button", { name: escaped(j.licenseClass) })).toContainText("General");
      await expectAccessible(page);
      await shot(page, "join-details", info.project.name, colorScheme);
      await continueButton(page).press("Enter");

      await expect(page.getByRole("heading", { level: 1, name: j.steps.check })).toBeFocused();
      await expect(page.locator("dd.ma-callsign")).toHaveText("N0CALL");
      await expect(page.getByText("May 1, 2034")).toBeVisible();
      // Change a detail, and Continue goes straight back to Check your answers.
      await page.getByRole("button", { name: fill(j.changeLabel, { field: j.name }) }).press("Enter");
      await expect(page.getByRole("heading", { level: 1, name: j.steps.details })).toBeFocused();
      await page.getByRole("textbox", { name: j.name, exact: true }).fill("Pat Q Sample");
      await continueButton(page).press("Enter");
      await expect(page.getByRole("heading", { level: 1, name: j.steps.check })).toBeFocused();
      await expect(page.getByText("Pat Q Sample")).toBeVisible();
      await expectAccessible(page);
      await shot(page, "join-check", info.project.name, colorScheme);
      // A person takes a few seconds; the spam check refuses a form sent faster than that.
      await page.waitForTimeout(3000);
      await page.getByRole("button", { name: j.send }).press("Enter");

      await expect(page.getByRole("heading", { level: 1, name: j.sentTitle })).toBeFocused();
      await expect(page.getByText(fill(j.sentEmail, { email }))).toBeVisible();
      await expectAccessible(page);
      await shot(page, "join-sent", info.project.name, colorScheme);
      // The server looked the call sign up for the approver's note, whatever the browser sent.
      const [stored] = await applicationsFrom(clubId, email);
      expect(stored).toMatchObject({ name: "Pat Q Sample", callSign: "N0CALL", licenseClass: "General", licenseLookup: "found", status: "waiting_for_payment", priceCents: 2500 });
    });
  });
}
