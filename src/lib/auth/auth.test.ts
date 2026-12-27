import { createHmac, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { club, person, session, user, withClub } from "@/db";
import { migrate } from "@/db/migrate";
import { deriveKey, generateMasterKey } from "@/lib/secrets";
import { createUserForPerson, getAuth, PersonEmailMissingError, updatePersonContact, withAuth } from ".";

const clubA = randomUUID();
const clubB = randomUUID();
const keyDir = mkdtempSync(join(tmpdir(), "myarc-auth-"));
const people: Record<string, string> = {};

async function addPerson(clubId: string, name: string, email: string | null) {
  const [row] = await withClub(clubId, (tx) => tx.insert(person).values({ clubId, name, email }).returning());
  return row!.id;
}

// The session cookie Better Auth sets: the token, signed with the secret (HMAC-SHA-256).
function sessionCookie(token: string) {
  const signature = createHmac("sha256", deriveKey("myarc:better-auth").toString("base64url"))
    .update(token)
    .digest("base64");
  return `better-auth.session_token=${encodeURIComponent(`${token}.${signature}`)}`;
}

beforeAll(async () => {
  // Better Auth would use these if MyARC let it; the derived secret must win.
  vi.stubEnv("BETTER_AUTH_SECRET", "env-secret-that-must-be-ignored-0123456789");
  vi.stubEnv("BETTER_AUTH_SECRETS", "2:env-secrets-that-must-be-ignored-0123456789");
  const keyPath = join(keyDir, "master");
  writeFileSync(keyPath, generateMasterKey());
  process.env.MYARC_KEY_PATH = keyPath;
  await migrate();
  for (const [id, label] of [
    [clubA, "a"],
    [clubB, "b"],
  ] as const) {
    await withClub(id, (tx) => tx.insert(club).values({ id, name: `Sample Club ${label}` }));
    people[label] = await addPerson(id, `Sample Person ${label}`, `n0call-${label}-${id}@example.org`);
  }
});

afterAll(async () => {
  for (const id of [clubA, clubB]) {
    await withClub(id, async (tx) => {
      await tx.delete(person).where(eq(person.clubId, id));
      await tx.delete(user).where(eq(user.clubId, id));
      await tx.delete(club).where(eq(club.id, id));
    });
  }
  rmSync(keyDir, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

describe("Better Auth configuration", () => {
  it("derives its secret from the master key, even with BETTER_AUTH_SECRET(S) set", async () => {
    const context = await withAuth(clubA, (auth) => auth.$context);
    const derived = deriveKey("myarc:better-auth").toString("base64url");
    expect(context.secret).toBe(derived);
    expect(JSON.stringify(context.secretConfig)).not.toContain("env-secret");
  });

  it("has the passkey and two-factor plugins and not the organization plugin", () => {
    const ids = (getAuth().options.plugins ?? []).map((plugin) => plugin.id);
    expect(ids).toEqual(expect.arrayContaining(["passkey", "two-factor"]));
    expect(ids).not.toContain("organization");
  });

  it("refuses database access outside withAuth", async () => {
    const context = await withAuth(clubA, (auth) => auth.$context);
    await expect(context.internalAdapter.findUserByEmail("n0call@example.org")).rejects.toThrow(/withAuth/);
  });
});

describe("people and users", () => {
  it("creates a user for a person, in the person's club, with the same name and email", async () => {
    const userId = await createUserForPerson(clubA, people.a!);
    const [row] = await withClub(clubA, (tx) => tx.select().from(user).where(eq(user.id, userId)));
    const [personRow] = await withClub(clubA, (tx) => tx.select().from(person).where(eq(person.id, people.a!)));
    expect(row).toMatchObject({ clubId: clubA, name: personRow!.name, email: personRow!.email });
    expect(personRow!.userId).toBe(userId);
    expect(await createUserForPerson(clubA, people.a!)).toBe(userId);
  });

  it("refuses a person without an email", async () => {
    const id = await addPerson(clubA, "Sample Vendor", null);
    await expect(createUserForPerson(clubA, id)).rejects.toThrow(PersonEmailMissingError);
  });

  it("keeps the user's name and email in step with the person's, both ways", async () => {
    const userId = await createUserForPerson(clubA, people.a!);
    const email = `n0call-new-${clubA}@example.org`;
    await updatePersonContact(clubA, people.a!, { name: "Sample Renamed", email });
    const [row] = await withClub(clubA, (tx) => tx.select().from(user).where(eq(user.id, userId)));
    expect(row).toMatchObject({ name: "Sample Renamed", email });

    await withAuth(clubA, async (auth) =>
      (await auth.$context).internalAdapter.updateUser(userId, { name: "Sample From Auth" }),
    );
    const [personRow] = await withClub(clubA, (tx) => tx.select().from(person).where(eq(person.id, people.a!)));
    expect(personRow).toMatchObject({ name: "Sample From Auth", email });
  });

  it("compares email case-insensitively and keeps the person's spelling", async () => {
    const id = await addPerson(clubA, "Sample Mixed", `N0CALL-Mixed-${clubA}@Example.org`);
    const userId = await createUserForPerson(clubA, id);
    const mixed = `N0CALL-Moved-${clubA}@Example.org`;
    await updatePersonContact(clubA, id, { name: "Sample Mixed", email: mixed });
    const found = await withAuth(clubA, async (auth) =>
      (await auth.$context).internalAdapter.findUserByEmail(mixed),
    );
    expect(found?.user.id).toBe(userId);

    await withAuth(clubA, async (auth) => (await auth.$context).internalAdapter.updateUser(userId, { emailVerified: true }));
    const [row] = await withClub(clubA, (tx) => tx.select().from(person).where(eq(person.id, id)));
    expect(row!.email).toBe(mixed);
  });

  it("changes nothing when the user's email clashes with another user's", async () => {
    const taken = await addPerson(clubA, "Sample Taken", `n0call-taken-${clubA}@example.org`);
    await createUserForPerson(clubA, taken);
    const [before] = await withClub(clubA, (tx) => tx.select().from(person).where(eq(person.id, people.a!)));
    await expect(
      updatePersonContact(clubA, people.a!, { name: "Sample Clash", email: `n0call-taken-${clubA}@example.org` }),
    ).rejects.toThrow();
    const [after] = await withClub(clubA, (tx) => tx.select().from(person).where(eq(person.id, people.a!)));
    expect(after).toEqual(before);
  });
});

describe("club isolation", () => {
  it("a session for club A resolves only under club A, which sees only its own people", async () => {
    const tokens: Record<string, string> = {};
    const users: Record<string, string> = {};
    for (const [id, label] of [
      [clubA, "a"],
      [clubB, "b"],
    ] as const) {
      const userId = await createUserForPerson(id, people[label]!);
      const created = await withAuth(id, async (auth) =>
        (await auth.$context).internalAdapter.createSession(userId),
      );
      tokens[label] = created.token;
      users[label] = userId;
      const [row] = await withClub(id, (tx) => tx.select().from(session).where(eq(session.token, created.token)));
      expect(row!.clubId).toBe(id);
    }

    const headers = new Headers({ cookie: sessionCookie(tokens.a!) });
    const underA = await withAuth(clubA, (auth) => auth.api.getSession({ headers }));
    expect(underA?.user.id).toBe(users.a);
    expect(await withAuth(clubB, (auth) => auth.api.getSession({ headers }))).toBeNull();

    const seen = await withAuth(clubA, (_auth, tx) => tx.select().from(person));
    expect(seen.map((p) => p.clubId)).toEqual(seen.map(() => clubA));
    expect(seen.map((p) => p.id)).not.toContain(people.b);
  });
});
