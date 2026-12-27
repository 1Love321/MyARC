import { sql } from "drizzle-orm";
import { type AnyPgColumn, check, foreignKey, index, pgTable, primaryKey, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { clubPolicy, CURRENT_CLUB_ID } from "../rls.ts";
import { clubIdColumn } from "./club.ts";
import { person } from "./person.ts";
import { position } from "./positions.ts";

// club_id defaults to the transaction's club; the club policy checks it.
const clubId = () => clubIdColumn().default(sql.raw(CURRENT_CLUB_ID));

/**
 * A set of permissions the club gives to positions, committees or people (glossary: Role).
 * Default roles have a key and a null name, shown from the message file roles.<key>.
 * Read and change roles through src/lib/permissions.
 */
export const role = pgTable(
  "role",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubId(),
    key: text("key").notNull(),
    name: text("name"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("role_club_id_key_unique").on(t.clubId, t.key), unique("role_club_id_id_unique").on(t.clubId, t.id), clubPolicy()],
);

// Composite key: a row can only point at a role in its own club, whatever row-level security allows.
const sameClubRole = (name: string, t: { clubId: AnyPgColumn; roleId: AnyPgColumn }) =>
  foreignKey({ name, columns: [t.clubId, t.roleId], foreignColumns: [role.clubId, role.id] }).onDelete("cascade");

/** One permission key (from src/lib/permissions/catalog.ts) a role holds. */
export const rolePermission = pgTable(
  "role_permission",
  {
    clubId: clubId(),
    roleId: uuid("role_id").notNull(),
    permission: text("permission").notNull(),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.permission] }), sameClubRole("role_permission_role_fk", t), clubPolicy()],
);

/** A role given to exactly one person, position or committee. */
export const roleGrant = pgTable(
  "role_grant",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubId(),
    roleId: uuid("role_id").notNull(),
    personId: uuid("person_id"),
    // committee_id gets its foreign key with the committee table.
    positionId: uuid("position_id"),
    committeeId: uuid("committee_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("role_grant_one_subject", sql`num_nonnulls(${t.personId}, ${t.positionId}, ${t.committeeId}) = 1`),
    unique("role_grant_person_unique").on(t.roleId, t.personId),
    unique("role_grant_position_unique").on(t.roleId, t.positionId),
    unique("role_grant_committee_unique").on(t.roleId, t.committeeId),
    index("role_grant_person_id_idx").on(t.personId),
    sameClubRole("role_grant_role_fk", t),
    // Composite keys: a grant can only point at a role, person or position in its own club.
    foreignKey({ name: "role_grant_person_fk", columns: [t.clubId, t.personId], foreignColumns: [person.clubId, person.id] }).onDelete("cascade"),
    foreignKey({ name: "role_grant_position_fk", columns: [t.clubId, t.positionId], foreignColumns: [position.clubId, position.id] }).onDelete(
      "cascade",
    ),
    clubPolicy(),
  ],
);
