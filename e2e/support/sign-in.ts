// Signs a person in through the real sign-in screen, reading the code from the mail capture server.
import { randomInt } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import messages from "../../messages/en-US.json" with { type: "json" };
import { MAIL_HTTP_PORT } from "./mail-capture.ts";

const t = messages.signIn;

export async function signIn(page: Page, email: string): Promise<void> {
  // Better Auth rate-limits per client address; each sign-in is its own client.
  await page.setExtraHTTPHeaders({ "x-forwarded-for": `10.${randomInt(1, 255)}.${randomInt(1, 255)}.${randomInt(1, 255)}` });
  await page.goto("/sign-in");
  await page.getByLabel(t.emailLabel).fill(email);
  await page.getByRole("button", { name: t.sendCode }).click();
  let code: string | undefined;
  await expect
    .poll(async () => {
      const response = await fetch(`http://127.0.0.1:${MAIL_HTTP_PORT}/messages?to=${encodeURIComponent(email)}`);
      code = /code: (\d{6})/.exec(((await response.json()) as string[]).at(-1) ?? "")?.[1];
      return code;
    })
    .toBeTruthy();
  await page.getByLabel(t.codeLabel).fill(code!);
  await page.getByRole("button", { name: t.signIn }).click();
  await page.waitForURL("/");
}
