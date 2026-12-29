import { randomInt } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { MAIL_HTTP_PORT } from "./support/mail-capture.ts";
import { addMember, expireCode, seedClub } from "./support/seed.ts";

// WCAG 2.2 AA is the floor (ADR 0013).
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const t = messages.signIn;

let clubId: string;

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
});

// Better Auth rate-limits per client address; each test is its own client so tests don't share limits.
test.beforeEach(async ({ page }) => {
  const octet = () => randomInt(1, 255);
  await page.setExtraHTTPHeaders({ "x-forwarded-for": `10.${octet()}.${octet()}.${octet()}` });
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
  // Colors are checked at rest: a button's hover transition, left by a tap on a phone, can be mid-way.
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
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
      await expect(field).not.toHaveAttribute("maxlength");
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
  // The refused request left the newest code working.
  await page.getByLabel(t.codeLabel).fill(await codeFor(email));
  await page.getByRole("button", { name: t.signIn }).click();
  await page.waitForURL("/");
});

test("explains an expired code and marks the field", async ({ page }) => {
  const email = await addMember(clubId);
  await askForCode(page, email);
  const code = await codeFor(email);
  await expireCode(clubId, email);
  await page.getByLabel(t.codeLabel).fill(code);
  await page.getByRole("button", { name: t.signIn }).click();
  await expect(page.getByRole("alert").filter({ hasText: t.expiredTitle })).toBeVisible();
  await expect(page.getByLabel(t.codeLabel)).toHaveAttribute("aria-invalid", "true");
});

test("says the code no longer works after the third wrong try", async ({ page }) => {
  const email = await addMember(clubId);
  await askForCode(page, email);
  const code = await codeFor(email);
  // A different wrong code each time, as a member retyping would enter.
  const wrong = ["000000", "111111", "222222", "333333"].filter((c) => c !== code);
  for (let i = 0; i < 3; i++) {
    await page.getByLabel(t.codeLabel).fill(wrong[i]!);
    const answered = page.waitForResponse((response) => response.url().includes("/sign-in/email-otp"));
    await page.getByRole("button", { name: t.signIn }).click();
    await answered;
    // Better Auth allows 3 sign-in tries every 10 seconds per client; stay inside that.
    if (i < 2) await expect(page.getByRole("alert").filter({ hasText: t.wrongTitle })).toBeVisible();
  }
  await expect(page.getByRole("alert").filter({ hasText: t.tooManyTitle })).toBeVisible();
  await expect(page.getByLabel(t.codeLabel)).toHaveAttribute("aria-invalid", "true");
});

test("shows the same page for an address that isn't in the club, and emails nothing", async ({ page }) => {
  const email = `n0call-stranger-${Date.now()}@example.org`;
  await askForCode(page, email);
  await expect(page.getByText(email)).toBeVisible();
  const response = await fetch(`http://127.0.0.1:${MAIL_HTTP_PORT}/messages?to=${encodeURIComponent(email)}`);
  expect(await response.json()).toEqual([]);
});

test("marks a malformed code on the field without sending it", async ({ page }) => {
  const email = await addMember(clubId);
  await askForCode(page, email);
  let tried = false;
  page.on("request", (request) => {
    if (request.url().includes("/sign-in/email-otp")) tried = true;
  });
  await page.getByLabel(t.codeLabel).fill("123");
  await page.getByRole("button", { name: t.signIn }).click();
  await expect(page.getByText(t.codeError)).toBeVisible();
  await expect(page.getByLabel(t.codeLabel)).toHaveAttribute("aria-invalid", "true");
  expect(tried).toBe(false);
});

test("says signing in failed, not sending, when the server fails", async ({ page }) => {
  const email = await addMember(clubId);
  await askForCode(page, email);
  await page.route("**/api/auth/sign-in/email-otp", (route) => route.fulfill({ status: 500, body: "{}" }));
  await page.getByLabel(t.codeLabel).fill(await codeFor(email));
  await page.getByRole("button", { name: t.signIn }).click();
  await expect(page.getByRole("alert").filter({ hasText: t.signInFailedTitle })).toBeVisible();
});

test("says the code couldn't be sent when sending fails", async ({ page }) => {
  await page.route("**/api/auth/email-otp/send-verification-otp", (route) => route.fulfill({ status: 500, body: "{}" }));
  await page.goto("/sign-in");
  await page.getByLabel(t.emailLabel).fill("n0call@example.org");
  await page.getByRole("button", { name: t.sendCode }).click();
  await expect(page.getByRole("alert").filter({ hasText: t.failedTitle })).toBeVisible();
});

test("goes back to the email step for a different address", async ({ page }) => {
  const email = await addMember(clubId);
  await askForCode(page, email);
  await page.getByRole("button", { name: t.otherEmail }).click();
  await expect(page.getByRole("heading", { level: 1, name: t.title })).toBeFocused();
  await expect(page.getByLabel(t.emailLabel)).toHaveValue(email);
});
