import { z } from "zod";
import { defineSetting } from "./define.ts";

const timeZones = new Set(["UTC", ...Intl.supportedValuesOf("timeZone")]);

/**
 * Every club setting (P0-04). Add a feature's settings here: a key (area.camelCaseName),
 * a zod schema, a default that passes it, and whether it is secret (encrypted at rest).
 */
export const settingRegistry = {
  /** The IANA time zone club dates and times are shown in; pass it to src/lib/format.ts. */
  "club.timeZone": defineSetting({
    schema: z.string().refine((zone) => timeZones.has(zone), "Must be an IANA time zone name"),
    default: "UTC",
    secret: false,
  }),
};
