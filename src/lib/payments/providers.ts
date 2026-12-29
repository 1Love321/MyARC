// The payment processors the app can take webhooks from. The Square adapter (#133) adds itself here.
import { paypalProvider } from "./paypal.ts";
import type { PaymentProvider } from "./provider.ts";
import { squareProvider } from "./square.ts";
import { stripeProvider } from "./stripe.ts";

export const providers: Readonly<Record<string, PaymentProvider>> = { stripe: stripeProvider, paypal: paypalProvider, square: squareProvider };
