import { getRequestConfig } from "next-intl/server";
import { defaultLocale } from "./config";

// One locale for now, so there is no locale in the URL and no detection.
// No time zone is set here: dates format through src/lib/format.ts with the club's time zone.
export default getRequestConfig(async () => ({
  locale: defaultLocale,
  messages: (await import(`../../messages/${defaultLocale}.json`)).default,
}));
