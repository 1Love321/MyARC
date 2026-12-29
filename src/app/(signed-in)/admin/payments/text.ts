import type { getTranslations } from "next-intl/server";
import type { ProviderText } from "./ProviderForm";

export type ProviderWords = ProviderText & { fee?: string; feeLink?: string };

/** Each processor's own words from paymentSettings.providers, looked up by its name; one without any shows its name. */
export function providerWords(t: Awaited<ReturnType<typeof getTranslations<"paymentSettings">>>): (name: string) => ProviderWords {
  // next-intl types raw() only for single messages, so the whole providers object is read untyped.
  const words = (t.raw as (key: string) => unknown)("providers") as Readonly<Record<string, ProviderWords>>;
  return (name) => (Object.hasOwn(words, name) ? words[name]! : { name });
}
