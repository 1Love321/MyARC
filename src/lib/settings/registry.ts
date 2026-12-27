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
  /** When the worker writes a backup (P0-14): five cron fields in the club's time zone. Daily at 03:00. */
  "backup.schedule": defineSetting({
    schema: z
      .string()
      .trim()
      .regex(/^[\d*/,-]+(\s+[\d*/,-]+){2}(\s+[\dA-Za-z*/,-]+){2}$/, "Must be a cron expression with five fields"),
    default: "0 3 * * *",
    secret: false,
  }),
  /** How many backups to keep; older ones are removed after each new backup. */
  "backup.keep": defineSetting({ schema: z.number().int().min(1).max(365), default: 14, secret: false }),
};
