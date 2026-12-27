import { AsyncLocalStorage } from "node:async_hooks";
import { createHmac } from "node:crypto";
import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { emailOTP, twoFactor } from "better-auth/plugins";
import { and, count, eq, lte, sql } from "drizzle-orm";
import * as schema from "@/db";
import { club, person, user, withClub, wrongCode, type ClubTransaction } from "@/db";
import { recordAudit } from "@/lib/audit";
import { sendEmailNow } from "@/lib/email";
import { deriveKey } from "@/lib/secrets";
import { getSetting, readSetting } from "@/lib/settings";
import { settingRegistry } from "@/lib/settings/registry";
import { factorsOf, type Factors, GUARDED_PATHS, needsStrongSignIn, REFUSED_PATHS, STEP_UP_PATHS, stepsUp } from "./strong.ts";

/**
 * Sign-in on Better Auth (P0-07, ADR 0016). Server code only. Every use of Better Auth goes
 * through withAuth, so its queries run in one withClub transaction under row-level security.
 */

export class PersonEmailMissingError extends Error {
  override name = "PersonEmailMissingError";
}

// strongSession: whether sessions Better Auth creates during this request are strong (src/lib/auth/strong.ts).
const current = new AsyncLocalStorage<{ clubId: string; tx: ClubTransaction; strongSession?: boolean }>();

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

/** How long an emailed sign-in code works. */
export const SIGN_IN_CODE_MINUTES = 10;

async function sendSignInCode(email: string, code: string) {
  const { clubId, tx } = scope();
  const [found] = await tx.select({ name: club.name }).from(club).where(eq(club.id, clubId));
  await sendEmailNow(clubId, {
    to: email,
    template: "signInCode",
    values: { code, clubName: found?.name ?? "", minutes: String(SIGN_IN_CODE_MINUTES) },
  });
}

function createAuth(address: string) {
  const site = new URL(address);
  const secret = deriveKey("myarc:better-auth").toString("base64url");
  return betterAuth({
    appName: "MyARC",
    // Set from the club.address setting, so BETTER_AUTH_URL is never read. The read of
    // BETTER_AUTH_TRUSTED_ORIGINS is removed by patches/better-auth@1.7.32.patch.
    baseURL: address,
    trustedOrigins: [site.origin],
    rateLimit: { enabled: true, storage: "memory" },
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
    // Checked in every environment; Better Auth skips the origin check under test by default.
    advanced: { database: { generateId: "uuid" }, disableOriginCheck: false },
    telemetry: { enabled: false },
    session: {
      // Never taken from a request: set only by the session hook below.
      additionalFields: { strong: { type: "boolean", required: false, defaultValue: false, input: false } },
    },
    user: {
      additionalFields: {
        clubId: { type: "string", required: true, input: false, defaultValue: () => scope().clubId },
      },
    },
    databaseHooks: {
      session: {
        create: { before: async (data) => ({ data: { ...data, strong: scope().strongSession === true } }) },
      },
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
    plugins: [
      passkey({
        // The relying party is the club's address: its host name and origin, never an env var.
        rpID: site.hostname,
        rpName: "MyARC",
        origin: site.origin,
        // Discoverable passkeys, so a member can sign in without typing an email first, and the
        // device's screen lock, fingerprint or face every time, so a passkey is a strong factor.
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
      }),
      // MyARC has no passwords; strong.ts decides who may turn the app on or off.
      twoFactor({ allowPasswordless: true }),
      emailOTP({
        // People are added by the club; an unknown address gets no code and no user.
        disableSignUp: true,
        expiresIn: SIGN_IN_CODE_MINUTES * 60,
        storeOTP: "hashed",
        allowedAttempts: 3,
        sendVerificationOTP: async ({ email, otp, type }) => {
          if (type === "sign-in") await sendSignInCode(email, otp);
        },
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;

const instances = new Map<string, Auth>();

/** The Better Auth instance for a club address. Call its API only inside withAuth. */
export function getAuth(address: string = settingRegistry["club.address"].default): Auth {
  let instance = instances.get(address);
  if (!instance) {
    instance = createAuth(address);
    instances.set(address, instance);
  }
  return instance;
}

/** Runs fn with Better Auth bound to one club, at the club's address, in one transaction. */
export async function withAuth<T>(clubId: string, fn: (auth: Auth, tx: ClubTransaction) => Promise<T>): Promise<T> {
  const instance = getAuth(await getSetting(clubId, "club.address"));
  return withClub(clubId, (tx) => current.run({ clubId, tx }, () => fn(instance, tx)));
}

// Code emails per email address, whatever client asks: Better Auth's own limits key on
// X-Forwarded-For, which a client can set. Kept in memory, like Better Auth's limits.
export const SIGN_IN_CODE_LIMIT = { max: 5, windowMinutes: 15 };
const codeRequests = new Map<string, number[]>();

function codeLimitReached(clubId: string, email: string, now = Date.now()): boolean {
  const key = `${clubId}:${email.trim().toLowerCase()}`;
  const since = now - SIGN_IN_CODE_LIMIT.windowMinutes * 60_000;
  const recent = (codeRequests.get(key) ?? []).filter((at) => at > since);
  if (recent.length >= SIGN_IN_CODE_LIMIT.max) {
    codeRequests.set(key, recent);
    return true;
  }
  codeRequests.set(key, [...recent, now]);
  return false;
}

// Wrong app or backup codes per person. Better Auth limits attempts only in its own sign-in
// challenge, not for a signed-in session stepping up, so a code-only session could otherwise guess.
// Counted in the wrong_code table, so a restart or another process doesn't reset the count.
export const APP_CODE_LIMIT = { max: 5, windowMinutes: 15 };

/** Wrong codes the user gave in the window, after waiting for any other code check of theirs to finish. */
async function wrongCodesOf(tx: ClubTransaction, clubId: string, userId: string): Promise<number> {
  // One code check per person at a time, so parallel guesses can't all pass the count.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('myarc:wrong-code'), hashtext(${userId}))`);
  const since = new Date(Date.now() - APP_CODE_LIMIT.windowMinutes * 60_000);
  // Older wrong codes no longer count; drop them so the table stays small.
  await tx.delete(wrongCode).where(and(eq(wrongCode.clubId, clubId), eq(wrongCode.userId, userId), lte(wrongCode.createdAt, since)));
  const [row] = await tx
    .select({ count: count() })
    .from(wrongCode)
    .where(and(eq(wrongCode.clubId, clubId), eq(wrongCode.userId, userId)));
  return row?.count ?? 0;
}

async function emailOf(request: Request): Promise<string | null> {
  try {
    const body = (await request.clone().json()) as { email?: unknown };
    return typeof body.email === "string" ? body.email : null;
  } catch {
    return null;
  }
}

/** The signed-in person, whether their session is strong and whether they need it to be (docs/specs/strong-sign-in.md). */
export interface SignedInPerson {
  id: string;
  name: string;
  email: string | null;
  strong: boolean;
  needsStrong: boolean;
}

async function personOfUser(tx: ClubTransaction, clubId: string, userId: string) {
  const [row] = await tx
    .select({ id: person.id, name: person.name, email: person.email })
    .from(person)
    .where(and(eq(person.clubId, clubId), eq(person.userId, userId)));
  return row;
}

/** The person signed in with the request's session cookie, in the club, or null. */
export function signedInPerson(clubId: string, headers: Headers): Promise<SignedInPerson | null> {
  return withAuth(clubId, async (auth, tx) => {
    const session = await auth.api.getSession({ headers });
    if (!session) return null;
    const row = await personOfUser(tx, clubId, session.user.id);
    if (!row) return null;
    return { ...row, strong: session.session.strong === true, needsStrong: await needsStrongSignIn(tx, clubId, row.id) };
  });
}

/** The signed-in person's passkey count and whether their authenticator app is on. */
export function signInFactors(clubId: string, personId: string): Promise<Factors> {
  return withClub(clubId, async (tx) => {
    const [row] = await tx
      .select({ userId: person.userId })
      .from(person)
      .where(and(eq(person.clubId, clubId), eq(person.id, personId)));
    return row?.userId ? factorsOf(tx, clubId, row.userId) : { passkeys: 0, app: false };
  });
}

export interface PasskeySummary {
  id: string;
  name: string | null;
  createdAt: string;
}

/** The signed-in person's passkeys, oldest first, or null when no one is signed in. */
export function passkeysOf(clubId: string, headers: Headers): Promise<PasskeySummary[] | null> {
  return withAuth(clubId, async (auth) => {
    if (!(await auth.api.getSession({ headers }))) return null;
    const rows = await auth.api.listPasskeys({ headers });
    return rows
      .map((row) => ({ id: row.id, name: row.name ?? null, createdAt: new Date(row.createdAt).toISOString() }))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  });
}

/** Answers a request to Better Auth's routes (/api/auth/...) for the club. */
export async function authHandler(clubId: string, request: Request): Promise<Response> {
  if (request.method === "POST" && new URL(request.url).pathname.endsWith("/email-otp/send-verification-otp")) {
    const email = await emailOf(request);
    // Checked before Better Auth runs, so a refused request leaves the member's current code working.
    if (email && codeLimitReached(clubId, email)) {
      return Response.json(
        { code: "TOO_MANY_REQUESTS", message: "Too many codes asked for this address" },
        { status: 429, headers: { "retry-after": String(SIGN_IN_CODE_LIMIT.windowMinutes * 60) } },
      );
    }
  }
  const path = new URL(request.url).pathname.replace(/^.*?\/api\/auth(?=\/)/, "");
  if (REFUSED_PATHS.has(path)) return Response.json({ code: "NOT_FOUND", message: "Not found" }, { status: 404 });
  return withAuth(clubId, async (auth, tx) => {
    const stepUp = STEP_UP_PATHS.has(path);
    const session = GUARDED_PATHS.has(path) || stepUp || path.startsWith("/two-factor/") ? await auth.api.getSession({ headers: request.headers }) : null;
    const factors = session && (GUARDED_PATHS.has(path) || stepUp) ? await factorsOf(tx, clubId, session.user.id) : null;
    const strong = session?.session.strong === true;
    // Finishing turning the app on (its code while it is still off) adds a factor, like turning it on.
    const guarded = GUARDED_PATHS.has(path) || (path === "/two-factor/verify-totp" && factors !== null && !factors.app);
    const codeCheck = session !== null && (path === "/two-factor/verify-totp" || path === "/two-factor/verify-backup-code");
    const wrongCodes = codeCheck ? await wrongCodesOf(tx, clubId, session.user.id) : 0;
    if (codeCheck && wrongCodes >= APP_CODE_LIMIT.max) {
      return Response.json(
        { code: "TOO_MANY_ATTEMPTS", message: "Too many wrong codes" },
        { status: 429, headers: { "retry-after": String(APP_CODE_LIMIT.windowMinutes * 60) } },
      );
    }
    if (guarded && session && factors && !strong && (factors.passkeys > 0 || factors.app)) {
      const who = await personOfUser(tx, clubId, session.user.id);
      if (!who || (await needsStrongSignIn(tx, clubId, who.id))) {
        return Response.json(
          { code: "STRONG_SIGN_IN_REQUIRED", message: "Use your passkey or authenticator app first" },
          { status: 403 },
        );
      }
    }
    // A passkey sign-in starts a strong session; Better Auth's two-factor routes replace the
    // session when they change it, and the replacement keeps its strength.
    const stepsUpNow = stepUp && stepsUp(path, factors);
    scope().strongSession = path === "/passkey/verify-authentication" || stepsUpNow || (path.startsWith("/two-factor/") && strong);
    const response = await auth.handler(request);
    if (codeCheck && !response.ok && response.status < 500) await recordWrongCode(tx, clubId, session.user.id, path, wrongCodes + 1);
    if (response.ok && stepsUpNow && session) {
      await tx.update(schema.session).set({ strong: true }).where(and(eq(schema.session.clubId, clubId), eq(schema.session.id, session.session.id)));
    }
    return response;
  });
}

/** Counts a wrong code and audits it, and the lock when it is the last one allowed. */
async function recordWrongCode(tx: ClubTransaction, clubId: string, userId: string, path: string, attempts: number) {
  await tx.insert(wrongCode).values({ clubId, userId, createdAt: new Date() });
  const who = await personOfUser(tx, clubId, userId);
  const actor = who?.id ?? "system";
  const kind = path === "/two-factor/verify-backup-code" ? "backup" : "app";
  await recordAudit(tx, { actor, action: "code.wrong", targetType: "person", targetId: who?.id ?? null, after: { kind, attempts } });
  if (attempts >= APP_CODE_LIMIT.max) {
    await recordAudit(tx, {
      actor,
      action: "code.lock",
      targetType: "person",
      targetId: who?.id ?? null,
      after: { minutes: APP_CODE_LIMIT.windowMinutes },
    });
  }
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

/** A session cookie to set on the response: Better Auth's name, signed value and attributes. */
export interface SessionCookie {
  name: string;
  value: string;
  options: { httpOnly: boolean; secure: boolean; sameSite: "lax" | "strict" | "none"; path: string; maxAge: number };
}

/**
 * Starts a session for a user in the caller's withClub transaction and returns the cookie that
 * carries it, signed as Better Auth signs its own. Only the installer calls it, for the
 * administrator it has just created in the same transaction (docs/specs/install-sign-in.md).
 */
export async function createSessionIn(tx: ClubTransaction, clubId: string, userId: string): Promise<SessionCookie> {
  const instance = getAuth(await readSetting(tx, clubId, "club.address"));
  return current.run({ clubId, tx }, async () => {
    const context = await instance.$context;
    const created = await context.internalAdapter.createSession(userId);
    const { name, attributes } = context.authCookies.sessionToken;
    const signature = createHmac("sha256", context.secret).update(created.token).digest("base64");
    const sameSite = String(attributes.sameSite ?? "lax").toLowerCase() as SessionCookie["options"]["sameSite"];
    return {
      name,
      value: `${created.token}.${signature}`,
      options: {
        httpOnly: attributes.httpOnly ?? true,
        secure: attributes.secure ?? false,
        sameSite,
        path: attributes.path ?? "/",
        maxAge: context.sessionConfig.expiresIn,
      },
    };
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
