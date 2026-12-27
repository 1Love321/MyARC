// US English is the first and, for now, only locale (P0-19). Add a locale by adding
// messages/<locale>.json and listing it here.
export const defaultLocale = "en-US";
export const locales = [defaultLocale] as const;
export type Locale = (typeof locales)[number];
