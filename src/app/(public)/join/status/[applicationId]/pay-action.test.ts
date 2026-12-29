import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The action without Next.js or a processor: redirect throws as Next.js's does, and the checkout is stubbed.
const clubId = randomUUID();
const id = randomUUID();
const mocks = vi.hoisted(() => ({
  start: vi.fn(),
  keyOk: vi.fn(() => true),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("redirect"), { to });
  },
}));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string, values: Record<string, string>) => `${key}:${values.typeName}` }));
vi.mock("@/lib/install", () => ({ installedClubId: async () => clubId }));
vi.mock("@/lib/membership/notify", () => ({ checkApplicationStatusKey: mocks.keyOk, notifyApplicant: vi.fn() }));
vi.mock("@/lib/payments", async () => {
  const { CheckoutError } = await import("@/lib/payments/checkout");
  return { CheckoutError, startApplicationCheckout: mocks.start };
});

const { payApplication } = await import("./actions");
const { CheckoutError } = await import("@/lib/payments/checkout");

function form(provider = "stripe", key = "sample-key") {
  const data = new FormData();
  data.set("applicationId", id);
  data.set("key", key);
  data.set("provider", provider);
  return data;
}

const destination = (promise: Promise<unknown>) => promise.then(() => "no redirect", (error: { to?: string }) => error.to ?? String(error));

beforeEach(() => {
  mocks.start.mockReset();
  mocks.keyOk.mockReturnValue(true);
});

describe("payApplication", () => {
  it("starts the chosen processor's checkout, described by the type, and sends the applicant there", async () => {
    mocks.start.mockResolvedValue({ url: "https://checkout.example.org/cs_sample" });
    expect(await destination(payApplication(form()))).toBe("https://checkout.example.org/cs_sample");
    const [club, app, provider, options] = mocks.start.mock.calls[0]!;
    expect([club, app, provider]).toEqual([clubId, id, "stripe"]);
    expect(options.description("Individual")).toBe("checkoutDescription:Individual");
  });

  it("comes back to the status page with the reason a checkout was refused", async () => {
    for (const reason of ["provider", "notDue", "notFound"] as const) {
      mocks.start.mockRejectedValueOnce(new CheckoutError(reason));
      const to = new URL(await destination(payApplication(form())), "http://localhost");
      expect(to.pathname).toBe(`/join/status/${id}`);
      expect(to.searchParams.get("payError")).toBe(reason);
      expect(to.searchParams.get("key")).toBe("sample-key");
    }
  });

  it("says the payment couldn't be started when the processor fails, logging only the error's name", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.start.mockRejectedValue(new TypeError("sk_test_secret leaked in a message"));
    const to = new URL(await destination(payApplication(form())), "http://localhost");
    expect(to.searchParams.get("payError")).toBe("failed");
    expect(JSON.stringify(warn.mock.calls)).not.toContain("sk_test_secret");
    warn.mockRestore();
  });

  it("starts nothing for a wrong status key", async () => {
    mocks.keyOk.mockReturnValue(false);
    expect(await destination(payApplication(form("stripe", "wrong")))).toBe("/sign-in");
    expect(mocks.start).not.toHaveBeenCalled();
  });
});
