import AxeBuilder from "@axe-core/playwright";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { setSetting } from "../src/lib/settings/index.ts";
import { addMember, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// Backup storage (docs/specs/backup-upload.md, part 2). WCAG 2.2 AA is the floor (ADR 0013).
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const b = messages.backups;
const PATH = "/admin/backups";

let clubId: string;

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
});

// A cancelled animation (the form remounts after each answer) is fine to stop waiting for.
async function expectAccessible(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
  const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
  expect(results.violations).toEqual([]);
}

const shot = (page: Page, screen: string, project: string, theme: string) =>
  page.screenshot({ path: `screenshots/${screen}-${project}-${theme}.png`, fullPage: true });

test("sends a signed-out visitor to the sign-in page", async ({ page }) => {
  await page.goto(PATH);
  await expect(page).toHaveURL(/\/sign-in$/);
});

test("a treasurer gets no backup storage menu item and no page", async ({ page }) => {
  await signIn(page, await addMember(clubId, "treasurer"));
  await expect(page.getByRole("link", { name: messages.nav.backups, includeHidden: true })).toHaveCount(0);
  const response = await page.goto(PATH);
  expect(response?.status()).toBe(404);
});

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`backup storage, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("an administrator sees the form and a refused save keeps what was typed", async ({ page }, info) => {
      await signIn(page, await addMember(clubId, "administrator"));
      await expect(page.getByRole("link", { name: messages.nav.backups, includeHidden: true }).first()).toHaveAttribute("href", PATH);
      await page.goto(PATH);
      await expect(page.getByRole("heading", { level: 1, name: b.title })).toBeVisible();
      await expect(page.getByRole("checkbox", { name: b.enabled })).toBeAttached();
      for (const label of [b.endpoint, b.region, b.bucket, b.accessKeyId, b.secretKey]) await expect(page.getByLabel(label, { exact: true })).toBeVisible();
      await expect(page.getByLabel(b.secretKey, { exact: true })).toHaveValue("");
      await expect(page.getByRole("button", { name: b.test })).toBeVisible();
      await expectAccessible(page);
      await shot(page, "backup-storage", info.project.name, colorScheme);

      // An endpoint that is not http or https is refused whatever else is saved; nothing changes.
      await page.getByLabel(b.endpoint, { exact: true }).fill("ftp://storage.example.org");
      await page.getByLabel(b.region, { exact: true }).fill("us-sample-1");
      await page.getByLabel(b.secretKey, { exact: true }).fill("typed-secret-N0CALL");
      await page.getByRole("button", { name: b.save }).click();
      const alert = page.getByRole("alert").filter({ hasText: b.error });
      await expect(alert).toBeVisible();
      await expect(alert.locator("..")).toBeFocused();
      await expect(page.getByLabel(b.endpoint, { exact: true })).toHaveAttribute("aria-invalid", "true");
      await expect(page.getByLabel(b.endpoint, { exact: true })).toHaveValue("ftp://storage.example.org");
      await expect(page.getByLabel(b.region, { exact: true })).toHaveValue("us-sample-1");
      await expect(page.getByLabel(b.secretKey, { exact: true })).toHaveValue("");
      await expect(alert).toContainText(`${b.endpoint}: ${b.errors.endpoint}`);
      await expectAccessible(page);
      await shot(page, "backup-storage-error", info.project.name, colorScheme);
    });
  });
}

test("saving, then testing the connection against a stand-in storage service", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Changes club settings; one project is enough.");
  // Answers as S3 does: a PUT into sample-backups succeeds, any other bucket does not exist.
  const puts: string[] = [];
  const s3 = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      const [, bucket, ...key] = new URL(req.url ?? "/", "http://localhost").pathname.split("/");
      if (req.method === "PUT" && bucket === "sample-backups") {
        puts.push(key.join("/"));
        res.writeHead(200).end();
      } else {
        res.writeHead(404, { "content-type": "application/xml" });
        res.end("<Error><Code>NoSuchBucket</Code><Message>The specified bucket does not exist</Message></Error>");
      }
    });
  });
  await new Promise<void>((done) => s3.listen(0, "127.0.0.1", done));
  const endpoint = `http://127.0.0.1:${(s3.address() as AddressInfo).port}`;
  const reset = async () => {
    await setSetting(clubId, "backup.storage", { enabled: false, endpoint: "", region: "", bucket: "", accessKeyId: "" });
    await setSetting(clubId, "backup.storageSecretKey", "");
  };
  try {
    // The empty state: upload off by default and no secret key saved.
    await reset();
    await signIn(page, await addMember(clubId, "administrator"));
    await page.goto(PATH);
    await expect(page.getByRole("checkbox", { name: b.enabled })).not.toBeChecked();
    await expect(page.getByText(b.secretKeyNone)).toBeVisible();
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.goto(PATH);
      const checkbox = page.getByRole("checkbox", { name: b.enabled });
      if (!(await checkbox.isChecked())) await checkbox.click({ force: true });
      await page.getByLabel(b.endpoint, { exact: true }).fill(endpoint);
      await page.getByLabel(b.region, { exact: true }).fill("");
      await page.getByLabel(b.bucket, { exact: true }).fill("sample-backups");
      await page.getByLabel(b.accessKeyId, { exact: true }).fill("AKIASAMPLEN0CALL");
      await page.getByLabel(b.secretKey, { exact: true }).fill("sample-secret-key-N0CALL");
      await page.getByRole("button", { name: b.save }).click();
      await expect(page.getByRole("status").filter({ hasText: b.saved })).toBeVisible();
      await expect(page.getByText(b.secretKeySaved)).toBeVisible();
      await expectAccessible(page);
      await shot(page, "backup-storage-saved", info.project.name, colorScheme);

      await page.getByRole("button", { name: b.test }).click();
      await expect(page.getByRole("status").filter({ hasText: b.connected })).toBeVisible();
      expect(puts).toContain("myarc-connection-test.txt");
      await expectAccessible(page);
      await shot(page, "backup-storage-connected", info.project.name, colorScheme);

      // Reloaded, the form shows the saved values and never the secret key.
      await page.reload();
      await expect(page.getByLabel(b.bucket, { exact: true })).toHaveValue("sample-backups");
      await expect(page.getByLabel(b.secretKey, { exact: true })).toHaveValue("");
      await page.getByLabel(b.bucket, { exact: true }).fill("missing-bucket");
      await page.getByRole("button", { name: b.save }).click();
      await expect(page.getByRole("status").filter({ hasText: b.saved })).toBeVisible();
      await page.getByRole("button", { name: b.test }).click();
      const failed = page.getByRole("alert").filter({ hasText: b.testFailed });
      await expect(failed).toContainText(b.reasons.noBucket);
      await expect(failed).toContainText("The specified bucket does not exist");
      await expectAccessible(page);
      await shot(page, "backup-storage-test-failed", info.project.name, colorScheme);
    }
  } finally {
    await reset();
    await new Promise((done) => s3.close(done));
  }
});
