import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { MAIL_HTTP_PORT } from "./support/mail-capture.ts";
import { addMember, seedClub } from "./support/seed.ts";

// WCAG 2.2 AA is the floor (ADR 0013).
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const t = messages.signIn;

let clubId: string;
let clientCount = 0;

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
});

// Better Auth rate-limits per client address; each test is its own client so tests don't share limits.
test.beforeEach(async ({ page }, info) => {
  clientCount += 1;
  await page.setExtraHTTPHeaders({ "x-forwarded-for": `198.51.100.${(info.workerIndex * 50 + clientCount) % 250}` });
});

async function codeFor(email: string): Promise<string> {
  let code: string | undefined;
  await expect
    .poll(async () => {
      const response = await fetch(`http://127.0.0.1:${MAIL_HTTP_PORT}/messages?to=${encodeURIComponent(email)}`);
      const raws = (await response.json()) as string[];
      code = /code: (\d{6})/.exec(raws.at(-1) ?? "")?.[1];
      return code;
    })
    .toBeTruthy();
  return code!;
}

async function expectAccessible(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
  expect(results.violations).toEqual([]);
}

async function askForCode(page: Page, email: string) {
  await page.goto("/sign-in");
  await page.getByLabel(t.emailLabel).fill(email);
  await page.getByRole("button", { name: t.sendCode }).click();
  await expect(page.getByRole("heading", { level: 1, name: t.codeTitle })).toBeFocused();
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`sign-in with an emailed code, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("signs in with a pasted code from the email, and axe passes on both steps", async ({ page, context }, info) => {
      const email = await addMember(clubId);
      const shot = (step: string) => `screenshots/sign-in-${step}-${info.project.name}-${colorScheme}.png`;

      await page.goto("/sign-in");
      await expect(page.getByRole("heading", { level: 1, name: t.title })).toBeVisible();
      await expect(page.locator("h1")).toHaveCount(1);
      await expectAccessible(page);
      await page.screenshot({ path: shot("email"), fullPage: true });

      await page.getByLabel(t.emailLabel).fill(email);
      await page.getByRole("button", { name: t.sendCode }).click();
      await expect(page.getByRole("heading", { level: 1, name: t.codeTitle })).toBeFocused();
      const field = page.getByLabel(t.codeLabel);
      await expect(field).toHaveAttribute("autocomplete", "one-time-code");
      await expect(field).toHaveAttribute("inputmode", "numeric");
      await expectAccessible(page);
      await page.screenshot({ path: shot("code"), fullPage: true });

      // Pasted as it might be copied, with a space in the middle.
      const code = await codeFor(email);
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await page.evaluate((text) => navigator.clipboard.writeText(text), `${code.slice(0, 3)} ${code.slice(3)}`);
      await field.focus();
      await field.press("ControlOrMeta+V");
      await expect(field).toHaveValue(`${code.slice(0, 3)} ${code.slice(3)}`);
      await page.getByRole("button", { name: t.signIn }).click();
      await page.waitForURL("/");

      const session = await context.request.get("/api/auth/get-session");
      expect(((await session.json()) as { user: { email: string } }).user.email).toBe(email);
    });

    test("explains a wrong code and sends a new one", async ({ page }, info) => {
      const email = await addMember(clubId);
      await askForCode(page, email);
      const code = await codeFor(email);
      await page.getByLabel(t.codeLabel).fill(code === "000000" ? "111111" : "000000");
      await page.getByRole("button", { name: t.signIn }).click();
      await expect(page.getByRole("alert").filter({ hasText: t.wrongTitle })).toBeVisible();
      await expect(page.getByLabel(t.codeLabel)).toHaveAttribute("aria-invalid", "true");
      await expectAccessible(page);
      await page.screenshot({ path: `screenshots/sign-in-wrong-code-${info.project.name}-${colorScheme}.png`, fullPage: true });

      await page.getByRole("button", { name: t.newCode }).click();
      await expect(page.getByRole("status").filter({ hasText: t.newCodeSent })).toBeVisible();
      await expect.poll(() => codeFor(email)).not.toBe(code);
      await page.getByLabel(t.codeLabel).fill(await codeFor(email));
      await page.getByRole("button", { name: t.signIn }).click();
      await page.waitForURL("/");
    });
  });
}

test("says to wait when too many codes are asked for", async ({ page }) => {
  const email = await addMember(clubId);
  await askForCode(page, email);
  for (let i = 0; i < 3; i++) {
    const answered = page.waitForResponse((response) => response.url().includes("/email-otp/send-verification-otp"));
    await page.getByRole("button", { name: t.newCode }).click();
    await answered;
  }
  await expect(page.getByRole("alert").filter({ hasText: t.rateTitle })).toBeVisible();
});
