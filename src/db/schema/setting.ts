import { boolean, jsonb, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { clubPolicy } from "../rls.ts";
import { clubIdColumn } from "./club.ts";

/**
 * One club setting that differs from its default (P0-04). Read and write it through
 * getSetting and setSetting in src/lib/settings; when is_secret is true, value holds
 * the sealed string from encryptSecret, never the plain value.
 */
export const setting = pgTable(
  "setting",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubIdColumn(),
    key: text("key").notNull(),
    value: jsonb("value").notNull(),
    isSecret: boolean("is_secret").notNull().default(false),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("setting_club_id_key_unique").on(t.clubId, t.key), clubPolicy()],
);
