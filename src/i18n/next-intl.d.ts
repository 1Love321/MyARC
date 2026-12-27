import type messages from "../../messages/en-US.json";
import type { Locale } from "./config";

// Type-checks every message key against messages/en-US.json.
declare module "next-intl" {
  interface AppConfig {
    Locale: Locale;
    Messages: typeof messages;
  }
}
