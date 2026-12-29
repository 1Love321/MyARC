// The payments.paypal-payouts job (docs/specs/paypal-payments.md, Part 3), with PayPal's API served
// locally. Sample data only; no live call.
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { club, paymentEvent, payout, setting, withClub } from "@/db";
import { scheduleJob } from "../../lib/jobs/index.ts";
import { setPayPalBaseUrlForTests } from "../../lib/payments/paypal.ts";
import { generateMasterKey } from "../../lib/secrets/index.ts";
import { setSetting } from "../../lib/settings/index.ts";
import { handlers } from "../handlers.ts";
import { PAYPAL_PAYOUTS_JOB, PAYPAL_PAYOUTS_RETRY, createPayPalPayoutsHandler, schedulePayPalPayouts } from "./paypal-payouts.ts";

vi.mock("../../lib/jobs/index.ts", async (original) => ({ ...(await original<object>()), scheduleJob: vi.fn(async () => {}) }));

const report = readFileSync(join(import.meta.dirname, "../../lib/payments/fixtures/paypal/transactions.json"), "utf8");
const credentials = { clientId: "SAMPLE-client-id-0003", clientSecret: "SAMPLE-client-secret-0003", webhookId: "1SAMPLE0WEBHOOK0ID", environment: "sandbox" };
const keyDir = mkdtempSync(join(tmpdir(), "myarc-paypal-payouts-"));
const now = new Date("2026-12-29T05:15:00Z");
let pages: Record<string, string> = {};
let queries: URLSearchParams[] = [];
let server: Server;
let clubId: string;

const run = () => withClub(clubId, (tx) => createPayPalPayoutsHandler({ now: () => now })({ id: randomUUID(), name: PAYPAL_PAYOUTS_JOB, clubId, payload: {}, attempt: 1, tx }));
const payouts = () => withClub(clubId, (tx) => tx.select().from(payout).where(eq(payout.provider, "paypal")));

beforeAll(async () => {
  server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://paypal.local");
    if (url.pathname === "/v1/oauth2/token") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ access_token: "A21SAMPLE-token", expires_in: 32400 }));
      return;
    }
    queries.push(url.searchParams);
    const page = url.pathname === "/v1/reporting/transactions" ? pages[url.searchParams.get("page") ?? "1"] : undefined;
    response.writeHead(page ? 200 : 404, { "content-type": "application/json" });
    response.end(page ?? "{}");
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  setPayPalBaseUrlForTests(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  const keyPath = join(keyDir, "master");
  writeFileSync(keyPath, generateMasterKey());
  process.env.MYARC_KEY_PATH = keyPath;
  clubId = randomUUID();
  await withClub(clubId, (tx) => tx.insert(club).values({ id: clubId, name: "Sample Radio Club" }));
});

beforeEach(() => {
  pages = { "1": report };
  queries = [];
});

afterAll(async () => {
  setPayPalBaseUrlForTests(undefined);
  await new Promise<void>((done) => server.close(() => done()));
  await withClub(clubId, (tx) => tx.delete(setting).where(eq(setting.clubId, clubId)));
  delete process.env.MYARC_KEY_PATH;
  rmSync(keyDir, { recursive: true, force: true });
});

describe("the payments.paypal-payouts job", () => {
  it("does nothing while the club has no PayPal keys, or only some of them", async () => {
    await run();
    await setSetting(clubId, "payments.credentials", { paypal: { clientId: credentials.clientId, clientSecret: credentials.clientSecret, environment: "sandbox" } });
    await run();
    expect(queries).toEqual([]);
    expect(await payouts()).toEqual([]);
  });

  it("records each completed transfer to the bank in the last seven days once, with its amount, currency and date", async () => {
    await setSetting(clubId, "payments.credentials", { paypal: credentials });
    await run();
    expect(queries[0]?.get("start_date")).toBe("2026-12-22T05:15:00Z");
    expect(queries[0]?.get("end_date")).toBe("2026-12-29T05:15:00Z");
    expect(await payouts()).toMatchObject([{ providerPayoutId: "SAMPLE0WITHDRAWAL01", amountCents: 12500, currency: "USD", arrivedAt: new Date("2026-12-27T15:00:00Z") }]);
    await run();
    expect(await payouts()).toHaveLength(1);
    expect(await withClub(clubId, (tx) => tx.select().from(paymentEvent).where(eq(paymentEvent.providerEventId, "transaction:SAMPLE0WITHDRAWAL01")))).toMatchObject([{ eventType: "transaction.T0400", outcome: "recorded" }]);
  });

  it("reads every page of the report", async () => {
    const second = JSON.parse(report) as { transaction_details: { transaction_info: Record<string, unknown> }[]; page: number; total_pages: number };
    second.transaction_details = [{ transaction_info: { ...second.transaction_details[0]!.transaction_info, transaction_id: "SAMPLE0WITHDRAWAL03", transaction_amount: { currency_code: "USD", value: "-7.5" } } }];
    pages = { "1": JSON.stringify({ ...JSON.parse(report), total_pages: 2 }), "2": JSON.stringify({ ...second, page: 2, total_pages: 2 }) };
    await run();
    expect(queries.map((q) => q.get("page"))).toEqual(["1", "2"]);
    expect((await payouts()).find((p) => p.providerPayoutId === "SAMPLE0WITHDRAWAL03")).toMatchObject({ amountCents: 750 });
  });

  it("fails the job when a page can't be read, so it is retried, and records nothing from earlier pages", async () => {
    const first = JSON.parse(report) as { transaction_details: { transaction_info: Record<string, unknown> }[] };
    first.transaction_details = [{ transaction_info: { ...first.transaction_details[0]!.transaction_info, transaction_id: "SAMPLE0WITHDRAWAL04" } }];
    pages = { "1": JSON.stringify({ ...first, total_pages: 2 }) };
    const warn = vi.spyOn(console, "log").mockImplementation(() => {});
    await expect(run()).rejects.toThrow();
    warn.mockRestore();
    expect((await payouts()).map((p) => p.providerPayoutId)).not.toContain("SAMPLE0WITHDRAWAL04");
  });

  it("records money back from the bank as a negative payout, and skips a transfer it can't read", async () => {
    const page = JSON.parse(report) as { transaction_details: { transaction_info: Record<string, unknown> }[] };
    const base = page.transaction_details[0]!.transaction_info;
    page.transaction_details = [
      { transaction_info: { ...base, transaction_id: "SAMPLE0RETURNED05", transaction_amount: { currency_code: "USD", value: "20.00" } } },
      { transaction_info: { ...base, transaction_id: "SAMPLE0BAD06", transaction_amount: { currency_code: "USD", value: "-1.234" } } },
      { transaction_info: { ...base, transaction_id: "SAMPLE0GOOD07" } },
    ];
    pages = { "1": JSON.stringify(page) };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await run();
    expect(warn).toHaveBeenCalledWith("PayPal payouts: 1 transfers could not be read and were skipped.");
    warn.mockRestore();
    const ids = new Map((await payouts()).map((p) => [p.providerPayoutId, p.amountCents]));
    expect(ids.get("SAMPLE0RETURNED05")).toBe(-2000);
    expect(ids.get("SAMPLE0GOOD07")).toBe(12500);
    expect(ids.has("SAMPLE0BAD06")).toBe(false);
  });

  it("is registered with its retry policy", () => {
    expect(handlers.find((entry) => entry.name === PAYPAL_PAYOUTS_JOB)?.retry).toEqual(PAYPAL_PAYOUTS_RETRY);
    expect(PAYPAL_PAYOUTS_RETRY).toMatchObject({ limit: 3, delaySeconds: 900, backoff: true, expireSeconds: 1800 });
  });
});

describe("schedulePayPalPayouts", () => {
  it("schedules the job daily at 05:15 in the club's time zone", async () => {
    await setSetting(clubId, "club.timeZone", "America/Phoenix");
    expect(await schedulePayPalPayouts(clubId)).toBe(true);
    expect(scheduleJob).toHaveBeenCalledWith(clubId, PAYPAL_PAYOUTS_JOB, "15 5 * * *", {}, "America/Phoenix");
  });
});
