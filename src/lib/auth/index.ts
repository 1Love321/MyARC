import { AsyncLocalStorage } from "node:async_hooks";
import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { twoFactor } from "better-auth/plugins";
import { and, eq, sql } from "drizzle-orm";
import * as schema from "@/db";
import { person, user, withClub, type ClubTransaction } from "@/db";
import { deriveKey } from "@/lib/secrets";

/**
 * Sign-in on Better Auth (P0-07, ADR 0016). Server code only. Every use of Better Auth goes
 * through withAuth, so its queries run in one withClub transaction under row-level security.
 */

export class PersonEmailMissingError extends Error {
  override name = "PersonEmailMissingError";
}

const current = new AsyncLocalStorage<{ clubId: string; tx: ClubTransaction }>();

function scope() {
  const store = current.getStore();
  if (!store) throw new Error("Better Auth reached the database outside withAuth");
  return store;
}

// Stands in for the database: forwards each use to the transaction withAuth opened.
const db = new Proxy({} as ClubTransaction, {
  get(_target, property) {
    const { tx } = scope();
    const value: unknown = Reflect.get(tx, property, tx);
    return typeof value === "function" ? value.bind(tx) : value;
  },
});

function createAuth() {
  const secret = deriveKey("myarc:better-auth").toString("base64url");
  return betterAuth({
    appName: "MyARC",
    // Both options are set so Better Auth never falls back to BETTER_AUTH_SECRET(S).
    secret,
    secrets: [{ version: 1, value: secret }],
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
        passkey: schema.passkey,
        twoFactor: schema.twoFactor,
      },
    }),
    advanced: { database: { generateId: "uuid" } },
    telemetry: { enabled: false },
    user: {
      additionalFields: {
        clubId: { type: "string", required: true, input: false, defaultValue: () => scope().clubId },
      },
    },
    databaseHooks: {
      user: {
        update: {
          // Keep the person's name and email in step when Better Auth changes the user.
          // Better Auth lowercases emails, so the person's own spelling is kept when only case differs.
          after: async (changed) => {
            const { clubId, tx } = scope();
            await tx
              .update(person)
              .set({
                name: changed.name,
                email: sql`case when lower(${person.email}) = ${changed.email} then ${person.email} else ${changed.email} end`,
              })
              .where(and(eq(person.clubId, clubId), eq(person.userId, changed.id)));
          },
        },
      },
    },
    plugins: [passkey(), twoFactor()],
  });
}

export type Auth = ReturnType<typeof createAuth>;

let auth: Auth | undefined;

/** The Better Auth instance. Call its API only inside withAuth. */
export function getAuth(): Auth {
  auth ??= createAuth();
  return auth;
}

/** Runs fn with Better Auth bound to one club, in one transaction. */
export function withAuth<T>(clubId: string, fn: (auth: Auth, tx: ClubTransaction) => Promise<T>): Promise<T> {
  const instance = getAuth();
  return withClub(clubId, (tx) => current.run({ clubId, tx }, () => fn(instance, tx)));
}

async function findPerson(tx: ClubTransaction, clubId: string, personId: string) {
  const [row] = await tx
    .select()
    .from(person)
    .where(and(eq(person.clubId, clubId), eq(person.id, personId)))
    .for("update");
  if (!row) throw new Error(`No person ${personId} in this club`);
  return row;
}

/** Gives a person a sign-in identity with their name and email, in the caller's withClub transaction; returns the user's ID. */
export function createUserForPersonIn(tx: ClubTransaction, clubId: string, personId: string): Promise<string> {
  const instance = getAuth();
  return current.run({ clubId, tx }, async () => {
    const found = await findPerson(tx, clubId, personId);
    if (found.userId) return found.userId;
    if (!found.email) throw new PersonEmailMissingError("A person needs an email address to sign in");
    const context = await instance.$context;
    const created = await context.internalAdapter.createUser({ name: found.name, email: found.email }, { method: "admin" });
    await tx
      .update(person)
      .set({ userId: created.id })
      .where(and(eq(person.clubId, clubId), eq(person.id, personId)));
    return created.id;
  });
}

/** createUserForPersonIn in a transaction of its own. */
export function createUserForPerson(clubId: string, personId: string): Promise<string> {
  return withClub(clubId, (tx) => createUserForPersonIn(tx, clubId, personId));
}

/** Changes a person's name and email, and their user's to match (the user's email in lowercase, as Better Auth keeps it). */
export function updatePersonContact(
  clubId: string,
  personId: string,
  contact: { name: string; email: string | null },
): Promise<void> {
  return withClub(clubId, async (tx) => {
    const found = await findPerson(tx, clubId, personId);
    if (found.userId && !contact.email) {
      throw new PersonEmailMissingError("A person who can sign in needs an email address");
    }
    await tx
      .update(person)
      .set(contact)
      .where(and(eq(person.clubId, clubId), eq(person.id, personId)));
    if (found.userId) {
      const email = contact.email!.toLowerCase();
      await tx
        .update(user)
        .set({
          name: contact.name,
          email,
          ...(email !== found.email?.toLowerCase() && { emailVerified: false }),
          updatedAt: new Date(),
        })
        .where(and(eq(user.clubId, clubId), eq(user.id, found.userId)));
    }
  });
}
