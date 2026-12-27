import AxeBuilder from "@axe-core/playwright";
import { devices, expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { getSetting, setSetting } from "../src/lib/settings/index.ts";
import { installedClubId } from "../src/lib/install/index.ts";
import { totp } from "./support/totp.ts";

// Runs first, against a fresh database (playwright.config.ts): the phone project walks every step,
// then the desktop project completes the install. Sample data only (CLAUDE.md).
const m = messages.install;
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const stepNames = [m.steps.club, m.steps.location, m.steps.fiscalYear, m.steps.admin, m.steps.check];
const device = () => test.info().project.name.replace("install-", "");

test.describe.configure({ mode: "serial" });

async function expectNoViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
  expect(results.violations).toEqual([]);
}

async function expectStep(page: Page, index: number) {
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(stepNames[index]!);
  await expect(page.getByText(m.progress.replace("{step}", String(index + 1)).replace("{total}", "5"))).toBeVisible();
  await expect(page.locator('[aria-current="step"]')).toHaveText(stepNames[index]!);
}

const selectButton = (page: Page, label: string) =>
  page.locator(".ma-select", { has: page.getByText(label, { exact: true }) }).getByRole("button");

async function choose(page: Page, label: string, option: string) {
  await selectButton(page, label).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

async function shoot(page: Page, name: string, colorScheme: string) {
  await page.screenshot({ path: `screenshots/install-${name}-${device()}-${colorScheme}.png`, fullPage: true });
}

test("a fresh install sends any page to the wizard", async ({ page, request }) => {
  // The app's own files and its API are not pages.
  for (const path of ["/icons/favicon-32.png", "/favicon.ico", "/api/auth/ok"]) {
    expect((await request.get(path, { maxRedirects: 0 })).status(), path).not.toBe(307);
  }
  for (const path of ["/", "/sign-in", "/components", "/no-such-page"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/install$/);
  }
  await expectStep(page, 0);
  // Back is absent on the first step.
  await expect(page.getByRole("button", { name: m.back })).toHaveCount(0);
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`walks every step with errors and no accessibility violations, ${colorScheme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto("/install");

    // Continue with nothing filled in: a summary with links at the top, and a message under each field.
    await page.getByRole("button", { name: m.continue }).click();
    const summary = page.getByRole("alert").filter({ hasText: m.problem });
    await expect(summary).toBeVisible();
    await expect(summary.locator("..")).toBeFocused();
    await expect(page.getByLabel(m.clubName)).toHaveAttribute("aria-invalid", "true");
    await expect(page.locator(".ma-error", { hasText: m.errors.clubName.required })).toBeVisible();
    const entityError = page.locator(".ma-error", { hasText: m.errors.entityType.required });
    await expect(entityError).toBeVisible();
    // A select's button can't carry aria-invalid; its message is tied to it instead.
    expect(await selectButton(page, m.entityType).getAttribute("aria-describedby")).toContain(await entityError.getAttribute("id"));
    await expectNoViolations(page);
    await shoot(page, "error", colorScheme);
    await summary.getByRole("link", { name: m.errors.entityType.required }).click();
    await expect(selectButton(page, m.entityType)).toBeFocused();
    await summary.getByRole("link", { name: m.errors.clubName.required }).click();
    await expect(page.getByLabel(m.clubName)).toBeFocused();

    await page.getByLabel(m.clubName).fill("Sample Amateur Radio Club");
    await choose(page, m.entityType, m.entityTypes.unincorporatedAssociation);
    await expectNoViolations(page);
    await shoot(page, "club", colorScheme);
    const continueBox = await page.getByRole("button", { name: m.continue }).boundingBox();
    expect(continueBox!.height).toBeGreaterThanOrEqual(44);
    await page.getByRole("button", { name: m.continue }).click();

    await expectStep(page, 1);
    // Back and Continue stay in the same place on every step.
    expect(await page.getByRole("button", { name: m.continue }).boundingBox()).toEqual(continueBox);
    const backBox = await page.getByRole("button", { name: m.back }).boundingBox();
    await choose(page, m.state, m.states.AZ);
    await choose(page, m.timeZone, m.timeZones["America/Phoenix"]);
    await expectNoViolations(page);
    await shoot(page, "location", colorScheme);
    await page.getByRole("button", { name: m.continue }).click();

    await expectStep(page, 2);
    await expect(selectButton(page, m.fiscalYearStart)).toContainText("January");
    await choose(page, m.fiscalYearStart, "July");
    await expectNoViolations(page);
    await shoot(page, "fiscal-year", colorScheme);
    await page.getByRole("button", { name: m.continue }).click();

    await expectStep(page, 3);
    await page.getByLabel(m.adminName).fill("Sample Administrator");
    await page.getByLabel(m.adminEmail).fill("n0call");
    await page.getByRole("button", { name: m.continue }).click();
    await expect(page.locator(".ma-error", { hasText: m.errors.adminEmail.invalid })).toBeVisible();
    await page.getByLabel(m.adminEmail).fill("n0call@example.org");
    await expectNoViolations(page);
    await shoot(page, "admin", colorScheme);
    await page.getByRole("button", { name: m.continue }).click();

    await expectStep(page, 4);
    const answers = page.locator("dl");
    for (const text of ["Sample Amateur Radio Club", m.entityTypes.unincorporatedAssociation, m.states.AZ, "July", "n0call@example.org"]) {
      await expect(answers).toContainText(text);
    }
    expect(await page.getByRole("button", { name: m.create }).boundingBox()).toEqual(continueBox);
    expect(await page.getByRole("button", { name: m.back }).boundingBox()).toEqual(backBox);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    expect((await page.getByRole("button", { name: m.changeLabel.replace("{field}", m.clubName) }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expectNoViolations(page);
    await shoot(page, "check", colorScheme);

    // Change goes back to the step, and Continue returns to Check your answers.
    await page.getByRole("button", { name: m.changeLabel.replace("{field}", m.state) }).click();
    await expectStep(page, 1);
    await page.getByRole("button", { name: m.continue }).click();
    await expectStep(page, 4);
    // Back goes one step back.
    await page.getByRole("button", { name: m.changeLabel.replace("{field}", m.state) }).click();
    await expectStep(page, 1);
    await page.getByRole("button", { name: m.back }).click();
    await expectStep(page, 0);
    await expect(page.getByLabel(m.clubName)).toHaveValue("Sample Amateur Radio Club");
  });
}

test("completes the wizard with the keyboard alone and lands signed in on sign-in security, with no email set up", async ({ page, context, browser }) => {
  test.skip(device() !== "desktop", "The phone project walks the steps; the desktop project installs.");
  // A second wizard, left open at Check your answers, is told the club exists once the first one installs.
  const other = await context.newPage();
  await other.goto("/install");
  await other.getByLabel(m.clubName).fill("Sample Amateur Radio Club");
  await choose(other, m.entityType, m.entityTypes.unincorporatedAssociation);
  await other.getByRole("button", { name: m.continue }).click();
  await choose(other, m.state, m.states.AZ);
  await choose(other, m.timeZone, m.timeZones["America/Phoenix"]);
  await other.getByRole("button", { name: m.continue }).click();
  await other.getByRole("button", { name: m.continue }).click();
  await other.getByLabel(m.adminName).fill("Sample Administrator");
  await other.getByLabel(m.adminEmail).fill("n0call@example.org");
  await other.getByRole("button", { name: m.continue }).click();
  await expectStep(other, 4);

  await page.goto("/install");

  async function tabTo(label: string, role: "textbox" | "select" | "button") {
    const target =
      role === "textbox" ? page.getByLabel(label) : role === "select" ? selectButton(page, label) : page.getByRole("button", { name: label });
    for (let i = 0; i < 20 && !(await target.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
    await expect(target).toBeFocused();
  }
  async function pick(label: string, option: string) {
    await tabTo(label, "select");
    await page.keyboard.press("Enter");
    await page.keyboard.type(option);
    await page.keyboard.press("Enter");
    await expect(selectButton(page, label)).toContainText(option);
  }
  async function next(index: number) {
    await tabTo(m.continue, "button");
    await page.keyboard.press("Enter");
    await expectStep(page, index);
  }

  await tabTo(m.clubName, "textbox");
  await page.keyboard.type("Sample Amateur Radio Club");
  await pick(m.entityType, m.entityTypes.nonprofitCorporation);
  await next(1);
  await pick(m.state, m.states.AZ);
  await pick(m.timeZone, m.timeZones["America/Phoenix"]);
  await next(2);
  await next(3);
  await tabTo(m.adminName, "textbox");
  await page.keyboard.type("Sample Administrator");
  await tabTo(m.adminEmail, "textbox");
  await page.keyboard.type("n0call@example.org");
  await next(4);
  await tabTo(m.create, "button");
  await page.keyboard.press("Enter");

  // The wizard signed the new administrator in, with no emailed code, since the club's email is
  // still not set up (docs/specs/install-sign-in.md). An administrator needs strong sign-in, so
  // they land on sign-in security to add a passkey or app (docs/specs/strong-sign-in.md).
  const security = page.getByRole("heading", { level: 1, name: messages.security.title });
  await expect(security).toBeVisible();
  await expect(page).toHaveURL(/\/account\/security$/);
  await expect(page.getByRole("link", { name: messages.security.addPasskey })).toBeVisible();
  await expect(page.getByText("Sample Administrator", { exact: true }).first()).toBeVisible();
  expect(await getSetting((await installedClubId())!, "email.transport")).toBe("none");
  const viewport = page.viewportSize()!;
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    for (const [name, size] of [["desktop", viewport], ["phone", devices["Pixel 7"].viewport]] as const) {
      await page.setViewportSize(size);
      await page.reload();
      await expect(security).toBeVisible();
      await expectNoViolations(page);
      await page.screenshot({ path: `screenshots/install-security-${name}-${colorScheme}.png`, fullPage: true });
    }
  }
  await page.setViewportSize(viewport);

  // The first administrator isn't locked out: the wizard's session turns on the authenticator app
  // and opens an officer page. A real install is reached at the default club address; this server
  // runs on another port, so the address follows it.
  await setSetting((await installedClubId())!, "club.address", new URL(page.url()).origin);
  await page.emulateMedia({ colorScheme: "light" });
  await page.getByRole("button", { name: messages.security.setUpApp }).click();
  const key = await page.getByText(messages.security.setupStepKey).locator("xpath=following-sibling::p[1]").textContent();
  await page.getByLabel(messages.security.appCodeLabel).fill(totp(key!));
  await page.getByRole("button", { name: messages.security.turnOn }).click();
  await expect(page.getByRole("region", { name: messages.security.backupCodesHeading }).getByRole("listitem")).toHaveCount(10);
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/admin$/);

  // The second wizard is told the club exists, and someone else's browser is not signed in.
  await other.getByRole("button", { name: m.create }).click();
  await expect(other.getByRole("alert").filter({ hasText: m.alreadyInstalled })).toBeVisible();
  await expect(other.getByRole("link", { name: m.signIn })).toHaveAttribute("href", "/sign-in");
  const otherPerson = await browser.newContext();
  const stranger = await otherPerson.newPage();
  await stranger.goto("/");
  await expect(stranger).toHaveURL(/\/sign-in$/);
  await otherPerson.close();
});

test("once installed, the wizard sends people to sign-in", async ({ page }) => {
  test.skip(device() !== "desktop", "Runs after the desktop project installs.");
  await page.goto("/install");
  await expect(page).toHaveURL(/\/sign-in$/);
});
