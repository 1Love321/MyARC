// The payment processors the app can take webhooks from. The Square and PayPal adapters (#133,
// #134) add themselves here.
import type { PaymentProvider } from "./provider.ts";
import { squareProvider } from "./square.ts";
import { stripeProvider } from "./stripe.ts";

export const providers: Readonly<Record<string, PaymentProvider>> = { stripe: stripeProvider, square: squareProvider };
