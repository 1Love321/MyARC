// A payment processor for unit tests only: it signs webhooks with HMAC-SHA-256 of the raw body
// under the webhookSecret credential, in the x-test-signature header. It never moves money.
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { PaymentProvider } from "./provider.ts";
import type { ProviderEvent } from "./record.ts";

export const TEST_SIGNATURE_HEADER = "x-test-signature";

export function signTestWebhook(secret: string, body: Uint8Array | string): string {
  return createHmac("sha256", secret).update(body).digest("hex");
}

const DATES = ["paidAt", "refundedAt", "arrivedAt"] as const;

export const testProvider: PaymentProvider = {
  name: "test",
  credentialFields: [{ key: "webhookSecret", pattern: /^\S{8,}$/ }],
  async testConnection(credentials) {
    return credentials.webhookSecret === "refused-sample" ? { ok: false, reason: "rejected" } : { ok: true };
  },
  async createCheckout(_credentials, request) {
    const id = `cs_${randomUUID()}`;
    return { url: `https://checkout.example.org/${id}?amount=${request.amountCents}`, providerCheckoutId: id };
  },
  async verifyWebhook(credentials, rawBody, headers) {
    const secret = credentials.webhookSecret;
    const given = headers.get(TEST_SIGNATURE_HEADER);
    if (!secret || !given || !/^[0-9a-f]{64}$/.test(given)) return false;
    return timingSafeEqual(Buffer.from(signTestWebhook(secret, rawBody), "hex"), Buffer.from(given, "hex"));
  },
  async parseWebhook(_credentials, rawBody) {
    const event = JSON.parse(Buffer.from(rawBody).toString("utf8")) as Record<string, unknown>;
    for (const key of DATES) if (typeof event[key] === "string") event[key] = new Date(event[key]);
    return event as ProviderEvent;
  },
  async refund() {
    return { providerRefundId: `re_${randomUUID()}` };
  },
};
