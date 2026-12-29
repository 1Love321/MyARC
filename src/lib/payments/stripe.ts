// The Stripe adapter (P1-06, P1-07, docs/specs/stripe-payments.md): Stripe Checkout in the club's
// own Stripe account, and its webhooks. The payer enters card details on Stripe's page, so no card
// data reaches the app. Server code only; nothing here logs a body or a key.
import Stripe from "stripe";
import type { PaymentProvider, ProviderCredentials } from "./provider.ts";
import type { ProviderEvent } from "./record.ts";

export const STRIPE_SIGNATURE_HEADER = "stripe-signature";

/** For tests: where the client sends API calls instead of api.stripe.com. */
export type StripeEndpoint = { host: string; port: number; protocol: "http" | "https" };

let endpoint: StripeEndpoint | undefined;
export function setStripeEndpointForTests(value: StripeEndpoint | undefined): void {
  endpoint = value;
}

function client(credentials: ProviderCredentials, { retries = 2, timeout = 20_000 } = {}): Stripe {
  const key = credentials.secretKey;
  if (!key) throw new Error("The Stripe secret key is not set.");
  return new Stripe(key, { maxNetworkRetries: retries, timeout, telemetry: false, ...endpoint });
}

const idOf = (value: string | { id: string } | null | undefined): string | null =>
  typeof value === "string" ? value : (value?.id ?? null);
const date = (seconds: number) => new Date(seconds * 1000);
const blankToNull = (value: string | undefined) => (value ? value : null);

// The balance transaction of a payment's charge holds Stripe's fee. It is fetched from Stripe,
// not taken from the webhook, which doesn't carry it.
async function paymentFrom(stripe: Stripe, event: Stripe.Event, session: Stripe.Checkout.Session): Promise<ProviderEvent> {
  const paymentIntentId = idOf(session.payment_intent);
  if (!paymentIntentId) throw new Error("The Checkout session has no payment.");
  const intent = await stripe.paymentIntents.retrieve(paymentIntentId, { expand: ["latest_charge.balance_transaction"] });
  const charge = intent.latest_charge;
  const balance = typeof charge === "object" && charge !== null ? charge.balance_transaction : null;
  // Not settled yet: fail, so Stripe sends the webhook again later.
  if (typeof balance !== "object" || balance === null) throw new Error("The payment has no balance transaction yet.");
  const metadata = session.metadata ?? {};
  // Gross, fee and currency all come from the balance transaction, so they are in the currency the
  // money reached the club's Stripe balance in, even when the payer paid in another.
  return {
    kind: "payment",
    eventId: event.id,
    type: event.type,
    providerPaymentId: paymentIntentId,
    grossCents: balance.amount,
    feeCents: balance.fee,
    currency: balance.currency.toUpperCase(),
    paidAt: date(balance.created),
    payerPersonId: blankToNull(metadata.payerPersonId),
    purposeType: metadata.purposeType || "other",
    purposeId: blankToNull(metadata.purposeId),
  };
}

async function refundFrom(stripe: Stripe, event: Stripe.Event, refund: Stripe.Refund): Promise<ProviderEvent> {
  const providerPaymentId = idOf(refund.payment_intent);
  if (refund.status !== "succeeded" || !providerPaymentId) return { kind: "ignored", eventId: event.id, type: event.type };
  const full = await stripe.refunds.retrieve(refund.id, { expand: ["balance_transaction"] });
  const balance = full.balance_transaction;
  // Not settled yet: fail, so Stripe sends the webhook again; a refund can't be corrected later.
  if (typeof balance !== "object" || balance === null) throw new Error("The refund has no balance transaction yet.");
  // A refund's balance transaction takes money out (a negative amount) and shows a fee Stripe
  // gives back as a negative fee, in the same currency as the payment's.
  return {
    kind: "refund",
    eventId: event.id,
    type: event.type,
    providerPaymentId,
    providerRefundId: refund.id,
    amountCents: -balance.amount,
    feeReturnedCents: balance.fee < 0 ? -balance.fee : 0,
    refundedAt: date(balance.created),
  };
}

export const stripeProvider: PaymentProvider = {
  name: "stripe",
  credentialFields: [
    // A secret key or a restricted key, test or live.
    { key: "secretKey", pattern: /^(sk|rk)_[A-Za-z0-9_]{8,}$/ },
    { key: "webhookSecret", pattern: /^whsec_[A-Za-z0-9+/=_-]{8,}$/ },
  ],

  // Reading the balance needs a valid key and moves no money; the webhook secret is checked by each webhook instead.
  async testConnection(credentials) {
    try {
      await client(credentials, { retries: 0, timeout: 10_000 }).balance.retrieve();
      return { ok: true };
    } catch (error) {
      if (error instanceof Stripe.errors.StripeAuthenticationError || error instanceof Stripe.errors.StripePermissionError) return { ok: false, reason: "rejected" };
      if (error instanceof Stripe.errors.StripeConnectionError || (error instanceof Stripe.errors.StripeError && (error.statusCode ?? 500) >= 500)) return { ok: false, reason: "unreachable" };
      return { ok: false, reason: "failed" };
    }
  },

  async createCheckout(credentials, request) {
    const metadata = {
      payerPersonId: request.payerPersonId ?? "",
      purposeType: request.purposeType,
      purposeId: request.purposeId ?? "",
    };
    const session = await client(credentials).checkout.sessions.create({
      mode: "payment",
      line_items: [
        {
          quantity: 1,
          price_data: { currency: request.currency.toLowerCase(), unit_amount: request.amountCents, product_data: { name: request.description } },
        },
      ],
      success_url: request.successUrl,
      cancel_url: request.cancelUrl,
      metadata,
      payment_intent_data: { metadata },
    });
    if (!session.url) throw new Error("Stripe returned a Checkout session without an address.");
    return { url: session.url, providerCheckoutId: session.id };
  },

  async verifyWebhook(credentials, rawBody, headers) {
    const secret = credentials.webhookSecret;
    const header = headers.get(STRIPE_SIGNATURE_HEADER);
    // Without the secret key a verified payment or refund couldn't be read, so take nothing.
    if (!secret || !credentials.secretKey || !header) return false;
    try {
      // Checks the HMAC and the timestamp (five minutes' tolerance) without parsing the body.
      return await Stripe.webhooks.signature!.verifyHeaderAsync(rawBody, header, secret);
    } catch (error) {
      if (error instanceof Stripe.errors.StripeSignatureVerificationError) return false;
      throw error;
    }
  },

  async parseWebhook(credentials, rawBody) {
    const event = Stripe.webhooks.constructEventWithoutVerification(Buffer.from(rawBody).toString("utf8"));
    const ignored: ProviderEvent = { kind: "ignored", eventId: event.id, type: event.type };
    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded": {
        const session = event.data.object;
        if (session.mode !== "payment" || session.payment_status !== "paid") return ignored;
        return paymentFrom(client(credentials), event, session);
      }
      case "refund.created":
      case "refund.updated":
        return refundFrom(client(credentials), event, event.data.object);
      case "payout.paid": {
        const payout = event.data.object;
        return { kind: "payout", eventId: event.id, type: event.type, providerPayoutId: payout.id, amountCents: payout.amount, currency: payout.currency.toUpperCase(), arrivedAt: date(payout.arrival_date) };
      }
      default:
        return ignored;
    }
  },

  async refund(credentials, request) {
    const refund = await client(credentials).refunds.create(
      { payment_intent: request.providerPaymentId, amount: request.amountCents },
      { idempotencyKey: request.idempotencyKey },
    );
    return { providerRefundId: refund.id };
  },
};
