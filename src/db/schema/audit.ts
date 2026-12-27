import { bigint, jsonb, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";
import { clubPolicy } from "../rls.ts";
import { clubIdColumn } from "./club.ts";

/**
 * The audit log (P0-11): one row per change or action, append-only, each row hashing the
 * one before it in the same club. A trigger rejects UPDATE, DELETE and TRUNCATE.
 * Write rows only with recordAudit from src/lib/audit.
 */
export const auditEntry = pgTable(
  "audit_entry",
  {
    clubId: clubIdColumn(),
    seq: bigint("seq", { mode: "number" }).notNull(),
    actor: text("actor").notNull(),
    action: text("action").notNull(),
    targetType: text("target_type").notNull(),
    targetId: text("target_id"),
    before: jsonb("before"),
    after: jsonb("after"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    prevHash: text("prev_hash").notNull(),
    hash: text("hash").notNull(),
  },
  (t) => [primaryKey({ columns: [t.clubId, t.seq] }), clubPolicy()],
);
