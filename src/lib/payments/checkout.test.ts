import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { club, payment, setting, withClub, type ClubTransaction } from "@/db";
import { migrate } from "@/db/migrate";
import { changeApplicationStatus, createApplication, createMembershipType, getApplication, routeApplication, submitApplication, type MembershipTypeInput } from "@/lib/membership";
import { applicationStatusUrl } from "@/lib/membership/notify";
import { generateMasterKey } from "@/lib/secrets";
import { readSetting, setSetting, writeSetting } from "@/lib/settings";
import { CheckoutError, checkoutProviders, handleWebhook, startApplicationCheckout, type PaymentProvider } from ".";
import { signTestWebhook, TEST_SIGNATURE_HEADER, testProvider } from "./test-adapter.ts";

// Sample data only. Clubs and their rows stay after the run: applications and payments are never deleted.
const clubA = randomUUID();
const clubB = randomUUID();
const secret = "whsec_sample_only";
const keyDir = mkdtempSync(join(tmpdir(), "myarc-checkout-"));
const inA = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubA, fn);
// A second adapter with a key the club hasn't saved, so it isn't connected.
const other: PaymentProvider = { ...testProvider, name: "other", credentialFields: [{ key: "apiKey", pattern: /^\S+$/ }] };
const list = { test: testProvider, other };
const description = (typeName: string) => `${typeName} membership`;
let n = 0;

const base: MembershipTypeInput = {
  name: "Individual",
  priceCents: 2400,
  termMonths: 12,
  renewalModel: "anniversary",
  proration: "none",
  votes: true,
  eligibilityNotes: "",
  householdAllowed: false,
};

async function waiting(input: Partial<MembershipTypeInput> = {}): Promise<string> {
  const typeId = await inA((tx) => createMembershipType(tx, "system", { ...base, name: `Type ${++n}`, ...input }));
  const id = await inA((tx) =>
    createApplication(tx, "applicant", { membershipTypeId: typeId, name: "Pat Sample", email: "pat@example.org", callSign: `N${++n}CALL`, licenseClass: "General", licenseExpiresOn: "2035-06-30" }),
  );
  await inA(async (tx) => {
    await submitApplication(tx, "applicant", id);
    await routeApplication(tx, "applicant", id);
  });
  return id;
}

const refusal = (promise: Promise<unknown>) => promise.then(() => "no error", (error: unknown) => (error instanceof CheckoutError ? error.reason : String(error)));
const statusOf = async (id: string) => (await inA((tx) => getApplication(tx, id)))!.status;

function webhookPayment(applicationId: string, grossCents: number, eventId = `evt_${randomUUID()}`) {
  const body = JSON.stringify({
    kind: "payment",
    eventId,
    type: "checkout.completed",
    providerPaymentId: `pay_${eventId}`,
    grossCents,
    feeCents: 100,
    currency: "USD",
    paidAt: "2026-12-29T15:00:00Z",
    payerPersonId: null,
    purposeType: "application",
    purposeId: applicationId,
  });
  return () => new Request("http://localhost/api/payments/test/webhook", { method: "POST", body, headers: { [TEST_SIGNATURE_HEADER]: signTestWebhook(secret, body) } });
}

beforeAll(async () => {
  const keyPath = join(keyDir, "master");
  writeFileSync(keyPath, generateMasterKey());
  process.env.MYARC_KEY_PATH = keyPath;
  await migrate();
  for (const id of [clubA, clubB]) await withClub(id, (tx) => tx.insert(club).values({ id, name: "Sample Club" }));
  for (const id of [clubA, clubB]) {
    await setSetting(id, "payments.credentials", { test: { webhookSecret: secret } });
    await setSetting(id, "club.modules", { finance: true });
  }
});

afterAll(async () => {
  for (const id of [clubA, clubB]) await withClub(id, (tx) => tx.delete(setting).where(eq(setting.clubId, id)));
  delete process.env.MYARC_KEY_PATH;
  rmSync(keyDir, { recursive: true, force: true });
});

describe("checkoutProviders", () => {
  it("lists the processors with every key saved, and none while the finance module is off", async () => {
    expect(await inA((tx) => checkoutProviders(tx, clubA, { providers: list }))).toEqual(["test"]);
    await inA((tx) => writeSetting(tx, clubA, "club.modules", { finance: false }));
    expect(await inA((tx) => checkoutProviders(tx, clubA, { providers: list }))).toEqual([]);
    await inA((tx) => writeSetting(tx, clubA, "club.modules", { finance: true }));
  });

  it("keeps the order of the providers list", async () => {
    const zeta: PaymentProvider = { ...testProvider, name: "zeta" };
    await setSetting(clubB, "payments.credentials", { test: { webhookSecret: secret }, zeta: { webhookSecret: secret } });
    expect(await withClub(clubB, (tx) => checkoutProviders(tx, clubB, { providers: { zeta, other, test: testProvider } }))).toEqual(["zeta", "test"]);
    await setSetting(clubB, "payments.credentials", { test: { webhookSecret: secret } });
  });
});

describe("startApplicationCheckout", () => {
  it("asks the processor for the amount still due, for the application, returning to the status link", async () => {
    const id = await waiting();
    const create = vi.spyOn(testProvider, "createCheckout");
    const { url } = await startApplicationCheckout(clubA, id, "test", { description, providers: list });
    expect(url).toMatch(/^https:\/\/checkout\.example\.org\/cs_.+\?amount=2400$/);
    const status = new URL(await applicationStatusUrl(clubA, id));
    const [credentials, request] = create.mock.calls[0]!;
    expect(credentials).toEqual({ webhookSecret: secret });
    expect(request).toMatchObject({ amountCents: 2400, currency: "USD", description: expect.stringMatching(/^Type \d+ membership$/), payerPersonId: null, purposeType: "application", purposeId: id });
    for (const [field, result] of [["successUrl", "done"], ["cancelUrl", "cancelled"]] as const) {
      const back = new URL(request[field]);
      expect(`${back.origin}${back.pathname}`).toBe(`${status.origin}${status.pathname}`);
      expect(back.searchParams.get("key")).toBe(status.searchParams.get("key"));
      expect(back.searchParams.get("checkout")).toBe(result);
    }
    create.mockRestore();
  });

  it("asks only for what is still due after a part payment", async () => {
    const id = await waiting();
    expect((await handleWebhook(webhookPayment(id, 1000)(), "test", { clubId: async () => clubA, providers: list, allow: () => true })).status).toBe(200);
    expect(await statusOf(id)).toBe("waiting_for_payment");
    expect((await startApplicationCheckout(clubA, id, "test", { description, providers: list })).url).toMatch(/\?amount=1400$/);
  });

  it("refuses an unknown or unconnected processor, another club's application and one with nothing due, calling no processor", async () => {
    const create = vi.spyOn(testProvider, "createCheckout");
    const id = await waiting();
    expect(await refusal(startApplicationCheckout(clubA, id, "other", { description, providers: list }))).toBe("provider");
    expect(await refusal(startApplicationCheckout(clubA, id, "stripe", { description, providers: list }))).toBe("provider");
    expect(await refusal(startApplicationCheckout(clubB, id, "test", { description, providers: list }))).toBe("notFound");
    expect(await refusal(startApplicationCheckout(clubA, randomUUID(), "test", { description, providers: list }))).toBe("notFound");
    const free = await waiting({ priceCents: 0 });
    expect(await refusal(startApplicationCheckout(clubA, free, "test", { description, providers: list }))).toBe("notDue");
    // Paid in full by a payment not yet routed (such as one recorded by hand): nothing is due.
    const paid = await waiting();
    await inA((tx) =>
      tx.insert(payment).values({ provider: "cash", providerPaymentId: `cash_${paid}`, purposeType: "application", purposeId: paid, grossCents: 2400, feeCents: 0, netCents: 2400, paidAt: new Date() }),
    );
    expect(await statusOf(paid)).toBe("waiting_for_payment");
    expect(await refusal(startApplicationCheckout(clubA, paid, "test", { description, providers: list }))).toBe("notDue");
    const asked = await waiting();
    await inA((tx) => changeApplicationStatus(tx, "system", asked, "needs_information", { message: "Which license class?" }));
    expect(await refusal(startApplicationCheckout(clubA, asked, "test", { description, providers: list }))).toBe("notDue");
    expect(create).not.toHaveBeenCalled();
    create.mockRestore();
  });
});

describe("a payment confirmed by webhook", () => {
  const options = (notifyApproved: (clubId: string, id: string) => Promise<unknown>) => ({ clubId: async () => clubA, providers: list, allow: () => true, notifyApproved });

  it("moves a manual type to waiting for approval and emails nobody", async () => {
    const id = await waiting();
    const notify = vi.fn(async () => true);
    expect((await handleWebhook(webhookPayment(id, 2400)(), "test", options(notify))).status).toBe(200);
    expect(await statusOf(id)).toBe("waiting_for_approval");
    expect(notify).not.toHaveBeenCalled();
  });

  it("approves an automatic type and emails the applicant once, also when the webhook is replayed", async () => {
    const id = await waiting({ approvalMode: "automatic" });
    const notify = vi.fn(async () => true);
    const request = webhookPayment(id, 2400);
    expect((await handleWebhook(request(), "test", options(notify))).status).toBe(200);
    expect((await handleWebhook(request(), "test", options(notify))).status).toBe(200);
    expect(await statusOf(id)).toBe("approved");
    expect(notify.mock.calls).toEqual([[clubA, id]]);
    // A later payment for the approved application sends no second approval.
    expect((await handleWebhook(webhookPayment(id, 500)(), "test", options(notify))).status).toBe(200);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("emails the applicationApproved template by default", async () => {
    const notify = await import("@/lib/membership/notify");
    const spy = vi.spyOn(notify, "notifyApplicant").mockResolvedValue(true);
    const id = await waiting({ approvalMode: "automatic" });
    expect((await handleWebhook(webhookPayment(id, 2400)(), "test", { clubId: async () => clubA, providers: list, allow: () => true })).status).toBe(200);
    expect(spy.mock.calls).toEqual([[clubA, id, "approved"]]);
    spy.mockRestore();
  });

  it("still answers 200 when the email fails, since the payment is stored", async () => {
    const id = await waiting({ approvalMode: "automatic" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await handleWebhook(webhookPayment(id, 2400)(), "test", options(async () => Promise.reject(new Error("smtp down"))))).status).toBe(200);
    expect(await statusOf(id)).toBe("approved");
    warn.mockRestore();
  });
});

describe("payments.manualInstructions", () => {
  it("is empty by default and holds up to 2,000 characters", async () => {
    expect(await inA((tx) => readSetting(tx, clubA, "payments.manualInstructions"))).toBe("");
    await inA((tx) => writeSetting(tx, clubA, "payments.manualInstructions", "Zelle to treasurer@example.org, or a check to the club."));
    expect(await inA((tx) => readSetting(tx, clubA, "payments.manualInstructions"))).toMatch(/^Zelle/);
    await expect(inA((tx) => writeSetting(tx, clubA, "payments.manualInstructions", "x".repeat(2001)))).rejects.toThrow();
  });
});
