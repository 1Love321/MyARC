// Signs a person in through the real sign-in screen, reading the code from the mail capture server.
import { randomInt } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import messages from "../../messages/en-US.json" with { type: "json" };
import { MAIL_HTTP_PORT } from "./mail-capture.ts";
import { markSignInStrong } from "./seed.ts";

const t = messages.signIn;

/**
 * Signs in with an emailed code and lands on the dashboard. Someone who needs strong sign-in is
 * sent to sign-in security instead; unless `strong` is false, the session is then marked strong,
 * as if they had used their passkey, so tests of other screens don't each set one up.
 */
export async function signIn(page: Page, email: string, { strong = true }: { strong?: boolean } = {}): Promise<void> {
  // Better Auth rate-limits per client address; each sign-in is its own client.
  await page.setExtraHTTPHeaders({ "x-forwarded-for": `10.${randomInt(1, 255)}.${randomInt(1, 255)}.${randomInt(1, 255)}` });
  const inbox = async () =>
    (await (await fetch(`http://127.0.0.1:${MAIL_HTTP_PORT}/messages?to=${encodeURIComponent(email)}`)).json()) as string[];
  // Signing in again: wait for this sign-in's email, not the last one's.
  const before = (await inbox()).length;
  await page.goto("/sign-in");
  await page.getByLabel(t.emailLabel).fill(email);
  await page.getByRole("button", { name: t.sendCode }).click();
  let code: string | undefined;
  await expect
    .poll(async () => {
      const messages = await inbox();
      code = messages.length > before ? /code: (\d{6})/.exec(messages.at(-1) ?? "")?.[1] : undefined;
      return code;
    })
    .toBeTruthy();
  await page.getByLabel(t.codeLabel).fill(code!);
  await page.getByRole("button", { name: t.signIn }).click();
  await page.waitForURL(/\/(account\/security)?$/);
  // The dashboard's address shows before the server sends someone who needs strong sign-in on,
  // so wait for the page that finally loads: the dashboard's heading or sign-in security's.
  const landed = page.getByRole("heading", { level: 1, name: new RegExp(`^(${messages.dashboard.title}|${messages.security.title})$`) });
  await expect(landed).toBeVisible();
  if (!strong || (await landed.textContent()) !== messages.security.title) return;
  await markSignInStrong(email);
  await page.goto("/");
}
