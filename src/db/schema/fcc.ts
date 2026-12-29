import { sql } from "drizzle-orm";
import { date, pgPolicy, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/**
 * The FCC's amateur licenses (P1-15, docs/specs/fcc-license-data.md), loaded weekly from the
 * FCC's bulk file by the fcc.import job. Public data, the same for every club, so it has no
 * club_id: every club may read it, and only the import (which sets app.fcc_import) writes it.
 */
export const fccLicense = pgTable(
  "fcc_license",
  {
    callSign: text("call_sign").primaryKey(),
    name: text("name").notNull(),
    /** The FCC operator class code (T, G, E, A, N or P), or null when the file has none. */
    licenseClass: text("license_class"),
    /** The FCC license status code, such as A (active), E (expired), C (cancelled). */
    status: text("status").notNull(),
    grantedOn: date("granted_on"),
    expiresOn: date("expires_on"),
    cancelledOn: date("cancelled_on"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  // Every club reads it; only a transaction that set app.fcc_import (the import) writes it.
  () => [
    pgPolicy("shared_public_read", { as: "permissive", for: "select", using: sql`true` }),
    pgPolicy("fcc_import_write", {
      as: "permissive",
      for: "all",
      using: sql`current_setting('app.fcc_import', true) = 'on'`,
      withCheck: sql`current_setting('app.fcc_import', true) = 'on'`,
    }),
  ],
);
