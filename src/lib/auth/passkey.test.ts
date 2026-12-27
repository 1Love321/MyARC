import { createHmac, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { club, passkey, person, setting, user, withClub } from "@/db";
import { migrate } from "@/db/migrate";
import { deriveKey, generateMasterKey } from "@/lib/secrets";
import { setSetting } from "@/lib/settings";
import { authHandler, createUserForPerson, passkeysOf, withAuth } from ".";

// Passkeys (P0-07, docs/specs/passkeys.md): the relying party comes from club.address.
const clubA = randomUUID();
const clubB = randomUUID();
const keyDir = mkdtempSync(join(tmpdir(), "myarc-passkey-"));
const address = { [clubA]: "https://members.example.org", [clubB]: "https://other.example.org:8443" };
const cookies: Record<string, string> = {};
const users: Record<string, string> = {};

function sessionCookie(token: string) {
  const signature = createHmac("sha256", deriveKey("myarc:better-auth").toString("base64url"))
    .update(token)
    .digest("base64");
  // The club addresses are https, so Better Auth uses its secure cookie name.
  return `__Secure-better-auth.session_token=${encodeURIComponent(`${token}.${signature}`)}`;
}

function get(clubId: string, path: string) {
  return authHandler(
    clubId,
    new Request(`${address[clubId]}/api/auth${path}`, { headers: { cookie: cookies[clubId]!, origin: address[clubId]! } }),
  );
}

beforeAll(async () => {
  // Better Auth would use these if MyARC let it; the club's address must win.
  vi.stubEnv("BETTER_AUTH_URL", "https://env.example.net");
  vi.stubEnv("BETTER_AUTH_TRUSTED_ORIGINS", "https://env.example.net");
  const keyPath = join(keyDir, "master");
  writeFileSync(keyPath, generateMasterKey());
  process.env.MYARC_KEY_PATH = keyPath;
  await migrate();
  for (const id of [clubA, clubB]) {
    await withClub(id, (tx) => tx.insert(club).values({ id, name: "Sample Radio Club" }));
    await setSetting(id, "club.address", address[id]!);
    const [row] = await withClub(id, (tx) =>
      tx.insert(person).values({ clubId: id, name: "Sample Member", email: `n0call-${id}@example.org` }).returning(),
    );
    users[id] = await createUserForPerson(id, row!.id);
    const created = await withAuth(id, async (auth) => (await auth.$context).internalAdapter.createSession(users[id]!));
    cookies[id] = sessionCookie(created.token);
  }
});

afterAll(async () => {
  // Clubs stay: their audit entries are append-only.
  for (const id of [clubA, clubB]) {
    await withClub(id, async (tx) => {
      await tx.delete(person).where(eq(person.clubId, id));
      await tx.delete(user).where(eq(user.clubId, id));
      await tx.delete(setting).where(eq(setting.clubId, id));
    });
  }
  rmSync(keyDir, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

describe("passkey relying party", () => {
  it("registers passkeys for the club address's host name, asking for a discoverable passkey", async () => {
    const response = await get(clubA, "/passkey/generate-register-options");
    expect(response.status).toBe(200);
    const options = (await response.json()) as { rp: { id: string; name: string }; authenticatorSelection: { residentKey: string } };
    expect(options.rp).toEqual({ id: "members.example.org", name: "MyARC" });
    expect(options.authenticatorSelection.residentKey).toBe("required");
  });

  it("signs in with passkeys for the club address's host name, port left out", async () => {
    const response = await get(clubB, "/passkey/generate-authenticate-options");
    expect(response.status).toBe(200);
    expect(((await response.json()) as { rpId: string }).rpId).toBe("other.example.org");
  });

  it("checks credentials against the club address's origin only", async () => {
    const optionsOf = (id: string) =>
      withAuth(id, async (auth) => auth.options.plugins.find((plugin) => plugin.id === "passkey")?.options);
    expect(await optionsOf(clubA)).toMatchObject({ rpID: "members.example.org", origin: "https://members.example.org" });
    expect(await optionsOf(clubB)).toMatchObject({ rpID: "other.example.org", origin: "https://other.example.org:8443" });
  });

  it("refuses a passkey request from another origin, even one in BETTER_AUTH_TRUSTED_ORIGINS", async () => {
    const response = await authHandler(
      clubA,
      new Request(`${address[clubA]}/api/auth/passkey/verify-registration`, {
        method: "POST",
        headers: { cookie: cookies[clubA]!, origin: "https://env.example.net", "content-type": "application/json" },
        body: JSON.stringify({ response: {} }),
      }),
    );
    expect(response.status).toBe(403);
  });

  it("lists only the signed-in person's passkeys in their own club", async () => {
    // Another person in club A, so the list must filter by person as well as by club.
    const [other] = await withClub(clubA, (tx) =>
      tx.insert(person).values({ clubId: clubA, name: "Sample Other", email: `n0call-other-${clubA}@example.org` }).returning(),
    );
    const otherUser = await createUserForPerson(clubA, other!.id);
    for (const [id, userId] of [
      [clubA, users[clubA]!],
      [clubA, otherUser],
      [clubB, users[clubB]!],
    ] as const) {
      await withClub(id, (tx) =>
        tx.insert(passkey).values({
          clubId: id,
          userId,
          name: `Sample key ${userId}`,
          publicKey: "sample",
          credentialID: randomUUID(),
          counter: 0,
          deviceType: "singleDevice",
          backedUp: false,
          createdAt: new Date(),
        }),
      );
    }
    const response = await get(clubA, "/passkey/list-user-passkeys");
    const listed = (await response.json()) as { name: string }[];
    expect(listed.map((row) => row.name)).toEqual([`Sample key ${users[clubA]}`]);
    const summaries = await passkeysOf(clubA, new Headers({ cookie: cookies[clubA]! }));
    expect(summaries?.map((row) => row.name)).toEqual([`Sample key ${users[clubA]}`]);
    expect(await passkeysOf(clubA, new Headers())).toBeNull();
    // Oldest first.
    await withClub(clubA, (tx) =>
      tx.insert(passkey).values({
        clubId: clubA,
        userId: users[clubA]!,
        name: "Sample older key",
        publicKey: "sample",
        credentialID: randomUUID(),
        counter: 0,
        deviceType: "singleDevice",
        backedUp: false,
        createdAt: new Date(Date.now() - 86_400_000),
      }),
    );
    const ordered = await passkeysOf(clubA, new Headers({ cookie: cookies[clubA]! }));
    expect(ordered?.map((row) => row.name)).toEqual(["Sample older key", `Sample key ${users[clubA]}`]);
    // Club B's session means nothing in club A.
    expect(await passkeysOf(clubA, new Headers({ cookie: cookies[clubB]! }))).toBeNull();
  });
});
