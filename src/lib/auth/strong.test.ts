import { createHmac, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { auditEntry, club, passkey, person, role, session, setting, twoFactor, user, withClub, wrongCode } from "@/db";
import { migrate } from "@/db/migrate";
import { grantRole, seedDefaultRoles } from "@/lib/permissions";
import { createPosition, movePosition } from "@/lib/positions";
import { deriveKey, generateMasterKey } from "@/lib/secrets";
import { getSetting, setSetting } from "@/lib/settings";
import { settingRegistry } from "@/lib/settings/registry";
import { authHandler, createSessionIn, createUserForPerson, signedInPerson, withAuth } from ".";
import { needsStrongSignIn, stepsUp } from "./strong.ts";

// Strong sign-in (P0-07, docs/specs/strong-sign-in.md).
const clubId = randomUUID();
const address = "https://members.example.org";
const keyDir = mkdtempSync(join(tmpdir(), "myarc-strong-"));

let client = 0;

type Someone = { personId: string; userId: string; cookie: string };

function cookieFor(token: string) {
  const signature = createHmac("sha256", deriveKey("myarc:better-auth").toString("base64url")).update(token).digest("base64");
  return `__Secure-better-auth.session_token=${encodeURIComponent(`${token}.${signature}`)}`;
}

async function someone(roleKey?: string): Promise<Someone> {
  const [row] = await withClub(clubId, (tx) =>
    tx.insert(person).values({ clubId, name: "Sample Member", email: `n0call-${randomUUID()}@example.org` }).returning(),
  );
  const userId = await createUserForPerson(clubId, row!.id);
  if (roleKey) await grant(roleKey, { person: row!.id });
  const created = await withAuth(clubId, async (auth) => (await auth.$context).internalAdapter.createSession(userId));
  return { personId: row!.id, userId, cookie: cookieFor(created.token) };
}

function grant(roleKey: string, to: { person: string } | { position: string }) {
  return withClub(clubId, async (tx) => {
    const [found] = await tx.select({ id: role.id }).from(role).where(and(eq(role.clubId, clubId), eq(role.key, roleKey)));
    await grantRole(tx, "system", found!.id, to);
  });
}

function needs(personId: string) {
  return withClub(clubId, (tx) => needsStrongSignIn(tx, clubId, personId));
}

function post(who: Someone, path: string, body: unknown = {}, handler = authHandler) {
  return handler(
    clubId,
    new Request(`${address}/api/auth${path}`, {
      method: "POST",
      // A new client address each time, so Better Auth's per-address limit doesn't answer first.
      headers: { cookie: who.cookie, origin: address, "content-type": "application/json", "x-forwarded-for": `10.0.${++client % 250}.${client % 200}` },
      body: JSON.stringify(body),
    }),
  );
}

function addPasskey(who: Someone) {
  return withClub(clubId, (tx) =>
    tx.insert(passkey).values({
      clubId,
      userId: who.userId,
      name: "Sample phone",
      publicKey: "sample",
      credentialID: randomUUID(),
      counter: 0,
      deviceType: "singleDevice",
      backedUp: false,
      createdAt: new Date(),
    }),
  );
}

async function strongSessions(who: Someone) {
  const rows = await withClub(clubId, (tx) => tx.select({ strong: session.strong }).from(session).where(and(eq(session.clubId, clubId), eq(session.userId, who.userId))));
  return rows.map((row) => row.strong);
}

function setStrong(who: Someone, strong: boolean) {
  return withClub(clubId, (tx) =>
    tx.update(session).set({ strong }).where(and(eq(session.clubId, clubId), eq(session.userId, who.userId))),
  );
}

async function wrongCodeCount(who: Someone) {
  const rows = await withClub(clubId, (tx) => tx.select({ id: wrongCode.id }).from(wrongCode).where(eq(wrongCode.userId, who.userId)));
  return rows.length;
}

async function today() {
  return (await withClub(clubId, (tx) => tx.execute<{ d: string }>(sql`select current_date::text as d`))).rows[0]!.d;
}

/** Turns the app on for someone whose session is strong; returns its otpauth URI and backup codes. */
async function turnAppOn(who: Someone) {
  const { totpURI, backupCodes } = (await (await post(who, "/two-factor/enable")).json()) as { totpURI: string; backupCodes: string[] };
  const verified = await post(who, "/two-factor/verify-totp", { code: totp(totpURI) });
  expect(verified.status).toBe(200);
  // Turning it on replaces the session: follow the new cookie.
  const replaced = /__Secure-better-auth\.session_token=([^;]+)/.exec(verified.headers.get("set-cookie") ?? "")?.[1];
  who.cookie = `__Secure-better-auth.session_token=${replaced}`;
  return { totpURI, backupCodes };
}

// RFC 6238 with Better Auth's defaults (SHA-1, six digits, 30 seconds); the key is the base32 secret.
function totp(uri: string): string {
  const base32 = new URL(uri).searchParams.get("secret")!.replace(/=+$/, "");
  let bits = "";
  for (const char of base32) bits += "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(char).toString(2).padStart(5, "0");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac("sha1", key).update(counter).digest();
  const offset = mac[mac.length - 1]! & 0xf;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

beforeAll(async () => {
  const keyPath = join(keyDir, "master");
  writeFileSync(keyPath, generateMasterKey());
  process.env.MYARC_KEY_PATH = keyPath;
  await migrate();
  await withClub(clubId, async (tx) => {
    await tx.insert(club).values({ id: clubId, name: "Sample Radio Club" });
    await seedDefaultRoles(tx, "system");
  });
  await setSetting(clubId, "club.address", address);
});

afterAll(async () => {
  // The club stays: its audit entries are append-only, and position terms are history.
  await withClub(clubId, async (tx) => {
    await tx.delete(user).where(eq(user.clubId, clubId));
    await tx.delete(setting).where(eq(setting.clubId, clubId));
  });
  rmSync(keyDir, { recursive: true, force: true });
});

describe("who needs strong sign-in", () => {
  it("defaults to the administrator and treasurer roles and the Treasurer position", async () => {
    expect(settingRegistry["auth.strongSignIn"].default).toEqual({ roles: ["administrator", "treasurer"], positions: ["Treasurer"] });
    expect(await getSetting(clubId, "auth.strongSignIn")).toEqual({ roles: ["administrator", "treasurer"], positions: ["Treasurer"] });
  });

  it("needs it for an administrator, not for a member", async () => {
    expect(await needs((await someone("administrator")).personId)).toBe(true);
    expect(await needs((await someone("member")).personId)).toBe(false);
    expect(await needs((await someone()).personId)).toBe(false);
  });

  it("needs it from the day a person holds the Treasurer position, by name in any case, and not after", async () => {
    const holder = await someone();
    const next = await someone();
    const positionId = await withClub(clubId, (tx) => createPosition(tx, "system", "TREASURER"));
    const day = await today();
    expect(await needs(holder.personId)).toBe(false);
    // Mid-session: the same person, asked again, now needs it.
    await withClub(clubId, (tx) => movePosition(tx, "system", positionId, holder.personId, day));
    expect(await needs(holder.personId)).toBe(true);
    await withClub(clubId, (tx) => movePosition(tx, "system", positionId, next.personId, day));
    expect(await needs(holder.personId)).toBe(false);
    expect(await needs(next.personId)).toBe(true);
  });

  it("needs it for the treasurer role granted directly", async () => {
    expect(await needs((await someone("treasurer")).personId)).toBe(true);
  });

  it("needs it through a listed role granted to a position the person holds", async () => {
    const holder = await someone();
    const positionId = await withClub(clubId, (tx) => createPosition(tx, "system", "Sample Webmaster"));
    await grant("administrator", { position: positionId });
    const day = await today();
    await withClub(clubId, (tx) => movePosition(tx, "system", positionId, holder.personId, day));
    expect(await needs(holder.personId)).toBe(true);
  });

  it("follows the setting", async () => {
    const admin = await someone("administrator");
    const member = await someone("member");
    await setSetting(clubId, "auth.strongSignIn", { roles: ["member"], positions: [] });
    try {
      expect(await needs(admin.personId)).toBe(false);
      expect(await needs(member.personId)).toBe(true);
    } finally {
      await setSetting(clubId, "auth.strongSignIn", settingRegistry["auth.strongSignIn"].default);
    }
  });

  it("reports the session's strength and the need with the signed-in person, asked afresh on each request", async () => {
    const admin = await someone("administrator");
    expect(await signedInPerson(clubId, new Headers({ cookie: admin.cookie }))).toMatchObject({ strong: false, needsStrong: true });
    // A member given the Treasurer position mid-session needs it on their next request, in the same session.
    const member = await someone("member");
    const headers = new Headers({ cookie: member.cookie });
    expect(await signedInPerson(clubId, headers)).toMatchObject({ strong: false, needsStrong: false });
    const positionId = await withClub(clubId, (tx) => createPosition(tx, "system", "Treasurer"));
    await withClub(clubId, async (tx) => movePosition(tx, "system", positionId, member.personId, await today()));
    expect(await signedInPerson(clubId, headers)).toMatchObject({ strong: false, needsStrong: true });
  });
});

describe("making a session strong", () => {
  it("steps up for using the app or a backup code, and for a person's first factor only", () => {
    const none = { passkeys: 0, app: false };
    expect(stepsUp("/passkey/verify-registration", none)).toBe(true);
    expect(stepsUp("/passkey/verify-registration", { passkeys: 1, app: false })).toBe(false);
    expect(stepsUp("/passkey/verify-registration", { passkeys: 0, app: true })).toBe(false);
    expect(stepsUp("/two-factor/verify-totp", none)).toBe(true);
    expect(stepsUp("/two-factor/verify-totp", { passkeys: 1, app: false })).toBe(false);
    expect(stepsUp("/two-factor/verify-totp", { passkeys: 1, app: true })).toBe(true);
    expect(stepsUp("/two-factor/verify-backup-code", none)).toBe(false);
    expect(stepsUp("/two-factor/verify-backup-code", { passkeys: 0, app: true })).toBe(true);
    expect(stepsUp("/passkey/delete-passkey", none)).toBe(false);
  });

  it("turns the app on without a password, shows ten backup codes and makes the session strong; the app's code steps up a new code sign-in", async () => {
    const admin = await someone("administrator");
    const enabled = await post(admin, "/two-factor/enable");
    expect(enabled.status).toBe(200);
    const { totpURI, backupCodes } = (await enabled.json()) as { totpURI: string; backupCodes: string[] };
    expect(backupCodes).toHaveLength(10);
    expect(await strongSessions(admin)).toEqual([false]);
    const wrong = totp(totpURI) === "000000" ? "111111" : "000000";
    expect((await post(admin, "/two-factor/verify-totp", { code: wrong })).status).toBe(401);
    const verified = await post(admin, "/two-factor/verify-totp", { code: totp(totpURI) });
    expect(verified.status).toBe(200);
    // Turning it on replaced the session with a strong one.
    expect(await strongSessions(admin)).toEqual([true]);

    // Next time they sign in with only a code, the session isn't strong until they use the app.
    await withClub(clubId, (tx) => tx.delete(session).where(and(eq(session.clubId, clubId), eq(session.userId, admin.userId))));
    const created = await withAuth(clubId, async (auth) => (await auth.$context).internalAdapter.createSession(admin.userId));
    const again = { ...admin, cookie: cookieFor(created.token) };
    expect(await strongSessions(again)).toEqual([false]);
    // They can't make new backup codes or turn the app off without using it first.
    const refused = await post(again, "/two-factor/generate-backup-codes");
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ code: "STRONG_SIGN_IN_REQUIRED" });
    expect((await post(again, "/two-factor/verify-backup-code", { code: backupCodes[0] })).status).toBe(200);
    expect(await strongSessions(again)).toEqual([true]);
  });

  it("starts the installer's session weak", async () => {
    const admin = await someone("administrator");
    await withClub(clubId, (tx) => createSessionIn(tx, clubId, admin.userId));
    expect(await strongSessions(admin)).toEqual([false, false]);
  });

  it("locks the app's code after five wrong ones, even for a right one", async () => {
    const admin = await someone("administrator");
    await setStrong(admin, true);
    const { totpURI } = await turnAppOn(admin);
    await setStrong(admin, false);
    const wrong = totp(totpURI) === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) expect((await post(admin, "/two-factor/verify-totp", { code: wrong })).status).toBe(401);
    expect((await post(admin, "/two-factor/verify-totp", { code: totp(totpURI) })).status).toBe(429);
    expect(await strongSessions(admin)).toEqual([false]);
  });

  it("keeps the count in the database: a reloaded auth module still refuses, and the lock ends after 15 minutes", async () => {
    const admin = await someone("administrator");
    await setStrong(admin, true);
    const { totpURI, backupCodes } = await turnAppOn(admin);
    await setStrong(admin, false);
    const wrong = totp(totpURI) === "000000" ? "111111" : "000000";
    for (let i = 0; i < 4; i++) expect((await post(admin, "/two-factor/verify-totp", { code: wrong })).status).toBe(401);
    expect((await post(admin, "/two-factor/verify-backup-code", { code: "wrong-code" })).status).toBe(401);
    expect(await wrongCodeCount(admin)).toBe(5);

    // As after a restart: a fresh copy of the module, with nothing in memory.
    vi.resetModules();
    const reloaded = (await import("./index.ts")).authHandler;
    const refused = await post(admin, "/two-factor/verify-backup-code", { code: backupCodes[0] }, reloaded);
    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({ code: "TOO_MANY_ATTEMPTS" });
    expect(await strongSessions(admin)).toEqual([false]);

    // Sixteen minutes on, the wrong codes no longer count.
    await withClub(clubId, (tx) =>
      tx.update(wrongCode).set({ createdAt: sql`${wrongCode.createdAt} - interval '16 minutes'` }).where(eq(wrongCode.userId, admin.userId)),
    );
    expect((await post(admin, "/two-factor/verify-backup-code", { code: backupCodes[0] }, reloaded)).status).toBe(200);
    expect(await strongSessions(admin)).toEqual([true]);
    expect(await wrongCodeCount(admin)).toBe(0);
  });

  it("audits each wrong code and the lock", async () => {
    const admin = await someone("administrator");
    await setStrong(admin, true);
    const { totpURI } = await turnAppOn(admin);
    await setStrong(admin, false);
    const wrong = totp(totpURI) === "000000" ? "111111" : "000000";
    for (let i = 0; i < 4; i++) await post(admin, "/two-factor/verify-totp", { code: wrong });
    await post(admin, "/two-factor/verify-backup-code", { code: "wrong-code" });
    await post(admin, "/two-factor/verify-totp", { code: wrong });
    const entries = await withClub(clubId, (tx) =>
      tx
        .select({ actor: auditEntry.actor, action: auditEntry.action, targetType: auditEntry.targetType, after: auditEntry.after })
        .from(auditEntry)
        .where(and(eq(auditEntry.clubId, clubId), eq(auditEntry.targetId, admin.personId)))
        .orderBy(auditEntry.seq),
    );
    const codes = entries.filter((entry) => entry.action.startsWith("code."));
    expect(codes).toEqual([
      ...[1, 2, 3, 4].map((attempts) => ({ actor: admin.personId, action: "code.wrong", targetType: "person", after: { kind: "app", attempts } })),
      { actor: admin.personId, action: "code.wrong", targetType: "person", after: { kind: "backup", attempts: 5 } },
      { actor: admin.personId, action: "code.lock", targetType: "person", after: { minutes: 15 } },
    ]);
  });
});

describe("the route guard", () => {
  it("refuses changes to the factors of a person who needs strong sign-in, has one and isn't strong", async () => {
    const admin = await someone("administrator");
    await addPasskey(admin);
    const refused = await post(admin, "/passkey/delete-passkey", { id: randomUUID() });
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ code: "STRONG_SIGN_IN_REQUIRED" });
    expect((await post(admin, "/two-factor/enable")).status).toBe(403);
    expect((await post(admin, "/two-factor/disable")).status).toBe(403);
    expect((await post(admin, "/passkey/verify-registration", { response: {} })).status).toBe(403);
    const options = await authHandler(
      clubId,
      new Request(`${address}/api/auth/passkey/generate-register-options`, { headers: { cookie: admin.cookie, origin: address } }),
    );
    expect(options.status).toBe(403);
    // Once strong, the same request reaches Better Auth.
    await setStrong(admin, true);
    expect((await post(admin, "/passkey/delete-passkey", { id: randomUUID() })).status).not.toBe(403);
  });

  it("refuses finishing turning the app on once the person has a passkey", async () => {
    const admin = await someone("administrator");
    await addPasskey(admin);
    await setStrong(admin, true);
    const { totpURI } = (await (await post(admin, "/two-factor/enable")).json()) as { totpURI: string };
    await setStrong(admin, false);
    expect((await post(admin, "/two-factor/verify-totp", { code: totp(totpURI) })).status).toBe(403);
    const [row] = await withClub(clubId, (tx) =>
      tx.select({ verified: twoFactor.verified }).from(twoFactor).where(and(eq(twoFactor.clubId, clubId), eq(twoFactor.userId, admin.userId))),
    );
    expect(row?.verified).toBe(false);
  });

  it("lets a person with no factor add their first, and a member change theirs from a code sign-in", async () => {
    const admin = await someone("administrator");
    expect((await post(admin, "/passkey/generate-register-options")).status).not.toBe(403);
    const member = await someone("member");
    await addPasskey(member);
    expect((await post(member, "/passkey/delete-passkey", { id: randomUUID() })).status).not.toBe(403);
  });

  it("refuses the two-factor routes MyARC doesn't use", async () => {
    const admin = await someone("administrator");
    for (const path of ["/two-factor/get-totp-uri", "/two-factor/send-otp", "/two-factor/verify-otp"]) {
      expect((await post(admin, path)).status).toBe(404);
    }
  });
});
