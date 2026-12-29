import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { addMember, clubNameOf, resetBranding, sampleLogo, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// Runs in its own projects after the logo tests (playwright.config.ts), since it changes the club's branding.
test.describe.configure({ mode: "serial" });
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const b = messages.branding;
const themes = ["light", "dark"] as const;

let clubId: string;
let clubName: string;

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
  clubName = await clubNameOf(clubId);
  await resetBranding(clubId, clubName);
});
test.afterAll(async () => {
  await resetBranding(clubId, clubName);
});

async function expectAccessible(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
  const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
  expect(results.violations).toEqual([]);
}

/** Checks axe and takes the screenshot in each theme. */
async function shots(page: Page, screen: string, project: string) {
  for (const colorScheme of themes) {
    await page.emulateMedia({ colorScheme });
    await expectAccessible(page);
    await page.screenshot({ path: `screenshots/${screen}-${project.replace("-branding", "")}-${colorScheme}.png`, fullPage: true });
  }
}

/** The page uses the saved colors as club tokens in the light theme; both already pass, so they are used exactly. */
async function expectTheme(page: Page) {
  await page.emulateMedia({ colorScheme: "light" });
  const derived = { brand: "#8c1d2f", header: "#2e7d32" };
  const token = (name: string) => page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);
  await expect.poll(() => token("--brand")).toBe(derived.brand);
  await expect.poll(() => token("--header")).toBe(derived.header);
}

test("warns about a hard-to-read color and applies the suggested one", async ({ page }, info) => {
  await signIn(page, await addMember(clubId, "administrator"));
  await page.getByRole("link", { name: messages.nav.branding, includeHidden: true }).first().evaluate((link: HTMLAnchorElement) => link.click());
  await expect(page.getByRole("heading", { level: 1, name: b.title })).toBeVisible();
  const primary = page.getByRole("textbox", { name: b.primary });
  await primary.fill("#e8b923");
  // Checked when the person leaves the field, not while typing.
  const warning = page.getByRole("alert").filter({ hasText: "4.5:1" });
  await expect(warning).toHaveCount(0);
  await primary.blur();
  await expect(warning).toContainText(/1\.\d\d:1/);
  await shots(page, "branding-warning", info.project.name);

  const apply = warning.getByRole("button");
  const suggested = (await apply.textContent())!.match(/#[0-9a-f]{6}/)![0];
  await apply.click();
  await expect(primary).toHaveValue(suggested);
  await expect(primary).toBeFocused();
  await expect(page.getByRole("status").filter({ hasText: suggested })).toBeAttached();
  await expect(warning).toHaveCount(0);

  // An accent works behind white or ink text, so a light gold accent needs no change.
  const accent = page.getByRole("textbox", { name: b.secondary });
  await accent.fill("#e8b923");
  await accent.blur();
  await expect(page.getByRole("alert").filter({ hasText: "4.5:1" })).toHaveCount(0);
});

test("explains invalid fields, then saves and shows the new branding on every page", async ({ page }, info) => {
  await signIn(page, await addMember(clubId, "administrator"));
  await page.goto("/admin/branding");
  await page.getByRole("textbox", { name: b.clubName }).fill(" ");
  await page.getByRole("textbox", { name: b.secondary }).fill("teal");
  await page.getByRole("button", { name: b.save }).click();
  await expect(page.getByRole("alert").filter({ hasText: b.fixFields })).toBeVisible();
  await expect(page.getByText(b.errors.clubName).last()).toBeVisible();
  await expect(page.getByText(b.errors.color).last()).toBeVisible();
  await shots(page, "branding-error", info.project.name);
  // The summary links to each field.
  await page.getByRole("link", { name: `${b.clubName}: ${b.errors.clubName}` }).click();
  await expect(page.getByRole("textbox", { name: b.clubName })).toBeFocused();

  await page.getByRole("textbox", { name: b.clubName }).fill("Sample Branding Club");
  await page.getByRole("textbox", { name: b.callSign }).fill("n0call");
  await page.getByRole("textbox", { name: b.primary }).fill("#8c1d2f");
  await page.getByRole("textbox", { name: b.secondary }).fill("#2e7d32");
  await page.locator('input[type="file"]').setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: sampleLogo() });
  await page.getByRole("textbox", { name: b.logoAlt }).fill("Sample Branding Club logo");
  await page.getByRole("button", { name: b.save }).click();
  await expect(page.getByRole("status").filter({ hasText: b.saved })).toBeVisible();

  await expect(page.getByRole("textbox", { name: b.callSign })).toHaveValue("N0CALL");
  await expect(page.getByRole("textbox", { name: b.callSign })).toHaveClass(/ma-input-callsign/);
  await expect(page.getByRole("textbox", { name: b.logoAlt })).toHaveValue("Sample Branding Club logo");
  await expect(page.getByRole("banner").getByRole("link", { name: "Sample Branding Club" })).toBeVisible();
  await expectTheme(page);
  await shots(page, "branding-saved", info.project.name);

  await page.goto("/");
  await expectTheme(page);
  const logo = page.getByRole("banner").locator('img[src^="/club-logo"]');
  await expect.poll(() => logo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
});

test("someone who can't change settings sees the branding read-only", async ({ page }, info) => {
  await signIn(page, await addMember(clubId, "treasurer"));
  await page.goto("/admin/branding");
  await expect(page.getByText(b.readOnly)).toBeVisible();
  await expect(page.getByRole("textbox")).toHaveCount(0);
  await expect(page.getByRole("button", { name: b.save })).toHaveCount(0);
  await expect(page.getByText("N0CALL", { exact: true })).toHaveClass(/ma-callsign/);
  await expect(page.getByRole("main").getByRole("img", { name: "Sample Branding Club logo" })).toBeVisible();
  await shots(page, "branding-read-only", info.project.name);
});
