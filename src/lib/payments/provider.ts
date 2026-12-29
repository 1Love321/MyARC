// The adapter interface each payment processor implements (P1-07, ADR 0007). Payment happens on
// the processor's hosted checkout, so no card data ever reaches the app. Server code only.
import type { ProviderEvent } from "./record.ts";

/** The keys a club saved for one processor in the payments.credentials secret setting. */
export type ProviderCredentials = Readonly<Record<string, string>>;

/**
 * One key an adapter needs, and the format a value must have. A field with choices is a setting
 * rather than a secret (such as a test or live account): the settings screen offers the choices
 * and shows the saved one. `secret: false` marks a key the screen may show as it is typed, such as
 * Square's location ID (still never shown once saved).
 */
export type CredentialField = { key: string; pattern: RegExp; choices?: readonly string[]; secret?: false };

/** The processor accepted the keys, refused them, couldn't be reached (or had a fault), or answered with another error. */
export type ConnectionTest = { ok: true } | { ok: false; reason: "rejected" | "unreachable" | "failed" };

export type CheckoutRequest = {
  amountCents: number;
  currency: string;
  /** Shown on the processor's checkout page, such as "2027 dues". */
  description: string;
  payerPersonId: string | null;
  purposeType: string;
  purposeId: string | null;
  /** Where the processor sends the payer back to. */
  successUrl: string;
  cancelUrl: string;
};

/** What the webhook route knows about the request beyond its bytes and headers. */
export type WebhookContext = {
  /** The club's webhook address for this processor, as the payment settings screen shows it (Square signs it). */
  webhookUrl: string;
};

/** The webhook address for a processor under the club's web address (club.address). */
export function webhookUrlFor(clubAddress: string | URL, providerName: string): string {
  return new URL(`/api/payments/${providerName}/webhook`, clubAddress).href;
}

export type RefundRequest = {
  providerPaymentId: string;
  amountCents: number;
  /** The same key for a retried request, so the processor refunds once. */
  idempotencyKey: string;
};

export interface PaymentProvider {
  /** The name in the webhook path and the provider column, such as stripe. */
  readonly name: string;
  /** The keys the payment settings screen asks for (docs/specs/payment-settings.md). */
  readonly credentialFields: readonly CredentialField[];
  /** Checks the saved keys with the processor; called only when every key is saved. Moves no money. */
  testConnection(credentials: ProviderCredentials): Promise<ConnectionTest>;
  /** Starts a hosted checkout and returns the address to send the payer to. */
  createCheckout(credentials: ProviderCredentials, request: CheckoutRequest): Promise<{ url: string; providerCheckoutId: string }>;
  /**
   * True only when the signature over the raw body checks out. Must not use the body's contents (PayPal checks only its form, ADR 0028).
   * The webhook route always passes context; an adapter that needs it (Square signs the address) refuses without it.
   */
  verifyWebhook(credentials: ProviderCredentials, rawBody: Uint8Array, headers: Headers, context?: WebhookContext): Promise<boolean>;
  /** Turns a verified body into an event, fetching the fee if the webhook lacks it. Called only after verifyWebhook. */
  parseWebhook(credentials: ProviderCredentials, rawBody: Uint8Array): Promise<ProviderEvent>;
  /** Asks the processor for a full or partial refund; the refund itself is recorded from its webhook. */
  refund(credentials: ProviderCredentials, request: RefundRequest): Promise<{ providerRefundId: string }>;
}
