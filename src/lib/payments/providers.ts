// The payment processors the app can take webhooks from. The Stripe, Square and PayPal adapters
// (#132–#134) add themselves here.
import type { PaymentProvider } from "./provider.ts";

export const providers: Readonly<Record<string, PaymentProvider>> = {};
