import { sql } from "drizzle-orm";
import { boolean, index, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { clubPolicy, CURRENT_CLUB_ID } from "../rls.ts";
import { clubIdColumn } from "./club.ts";

// Better Auth's tables (ADR 0016), with its field names mapped to snake_case columns.
// club_id defaults to the transaction's club, so rows Better Auth writes inside withClub
// get it without Better Auth knowing; the club policy then checks it.

const clubId = () => clubIdColumn().default(sql.raw(CURRENT_CLUB_ID));
const id = () => uuid("id").primaryKey().defaultRandom();
const at = (name: string) => timestamp(name, { withTimezone: true });
const userId = () =>
  uuid("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" });

/** A sign-in identity: one per person who can sign in. Name and email mirror the person's. */
export const user = pgTable(
  "user",
  {
    id: id(),
    clubId: clubId(),
    name: text("name").notNull(),
    email: text("email").notNull().unique(),
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    twoFactorEnabled: boolean("two_factor_enabled").default(false),
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  () => [clubPolicy()],
);

export const session = pgTable(
  "session",
  {
    id: id(),
    clubId: clubId(),
    userId: userId(),
    token: text("token").notNull().unique(),
    expiresAt: at("expires_at").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    // Started with a passkey, or stepped up with one or the authenticator app (src/lib/auth/strong.ts).
    strong: boolean("strong").notNull().default(false),
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [index("session_user_id_idx").on(t.userId), clubPolicy()],
);

export const account = pgTable(
  "account",
  {
    id: id(),
    clubId: clubId(),
    userId: userId(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: at("access_token_expires_at"),
    refreshTokenExpiresAt: at("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [index("account_user_id_idx").on(t.userId), clubPolicy()],
);

export const verification = pgTable(
  "verification",
  {
    id: id(),
    clubId: clubId(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: at("expires_at").notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [index("verification_identifier_idx").on(t.identifier), clubPolicy()],
);

export const passkey = pgTable(
  "passkey",
  {
    id: id(),
    clubId: clubId(),
    userId: userId(),
    name: text("name"),
    publicKey: text("public_key").notNull(),
    credentialID: text("credential_id").notNull(),
    counter: integer("counter").notNull(),
    deviceType: text("device_type").notNull(),
    backedUp: boolean("backed_up").notNull(),
    transports: text("transports"),
    aaguid: text("aaguid"),
    createdAt: at("created_at"),
  },
  (t) => [
    index("passkey_user_id_idx").on(t.userId),
    index("passkey_credential_id_idx").on(t.credentialID),
    clubPolicy(),
  ],
);

export const twoFactor = pgTable(
  "two_factor",
  {
    id: id(),
    clubId: clubId(),
    userId: userId(),
    secret: text("secret").notNull(),
    backupCodes: text("backup_codes").notNull(),
    verified: boolean("verified").default(true),
    failedVerificationCount: integer("failed_verification_count").default(0),
    lockedUntil: at("locked_until"),
  },
  (t) => [index("two_factor_secret_idx").on(t.secret), index("two_factor_user_id_idx").on(t.userId), clubPolicy()],
);

/**
 * One wrong authenticator-app or backup code from a signed-in person (docs/specs/strong-sign-in.md).
 * Kept in the database so the lock survives a restart and holds across processes.
 */
export const wrongCode = pgTable(
  "wrong_code",
  {
    id: id(),
    clubId: clubId(),
    userId: userId(),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("wrong_code_user_id_created_at_idx").on(t.userId, t.createdAt), clubPolicy()],
);
