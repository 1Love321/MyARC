import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asc, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { installClub } from "@/app/install/actions";
import { auditEntry, club, person, role, session, setting, user, withClub } from "@/db";
import { useScratchDatabase, withLimitedLogin } from "@/db/scratch-database";
import { InstallRoleError } from "@/db/install";
import { verifyClub } from "@/lib/audit/verify";
import { createSessionIn, signedInPerson } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { generateMasterKey } from "@/lib/secrets";
import { getSetting, setSetting } from "@/lib/settings";
import { readUpload } from "@/lib/uploads";
import { install, installState, type InstallInput } from ".";

// Sample data only (CLAUDE.md).
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5f0b1d80000000049454e44ae426082", "hex");
const valid = (): InstallInput => ({
  clubName: "  Sample Amateur Radio Club ",
  state: "AZ",
  entityType: "nonprofitCorporation",
  timeZone: "America/Phoenix",
  fiscalYearStart: 7,
  primaryColor: "#8C1D2F",
  secondaryColor: "#e8b923",
  logo: { type: "image/png", data: PNG.toString("base64"), alt: "Sample club logo" },
  adminName: "Sample Administrator",
  adminEmail: "n0call@example.org",
});

// Lets a test make the user or session step fail, after the club, settings and person exist.
const failUser = vi.hoisted(() => ({ next: false }));
const failSession = vi.hoisted(() => ({ next: false }));
vi.mock("@/lib/auth", async (original) => {
  const auth = await original<typeof import("@/lib/auth")>();
  return {
    ...auth,
    createUserForPersonIn: (...args: Parameters<typeof auth.createUserForPersonIn>) => {
      if (!failUser.next) return auth.createUserForPersonIn(...args);
      failUser.next = false;
      return Promise.reject(new Error("Sample failure"));
    },
    createSessionIn: (...args: Parameters<typeof auth.createSessionIn>) => {
      if (!failSession.next) return auth.createSessionIn(...args);
      failSession.next = false;
      return Promise.reject(new Error("Sample session failure"));
    },
  };
});

// The server action sets its cookie through next/headers; outside a request, the test records it.
const cookieJar = vi.hoisted(() => ({ set: [] as unknown[][] }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ set: (...args: unknown[]) => cookieJar.set.push(args) }),
}));

/** Every session in the install's one club. */
const sessions = (clubId: string) => withClub(clubId, (tx) => tx.select().from(session));
const cookieHeader = (cookie: { name: string; value: string }) => new Headers({ cookie: `${cookie.name}=${encodeURIComponent(cookie.value)}` });

// Only the container can write to the uploads volume, so the logo goes to a temporary folder.
const uploads = vi.hoisted(() => ({ dir: "" }));
vi.mock("@/lib/settings/registry", async (original) => {
  const { settingRegistry } = await original<typeof import("@/lib/settings/registry")>();
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  uploads.dir = mkdtempSync(join(tmpdir(), "myarc-install-uploads-"));
  return { settingRegistry: { ...settingRegistry, "uploads.path": { ...settingRegistry["uploads.path"], default: uploads.dir } } };
});

/** The club's logo setting and its file's bytes. */
async function storedLogo(clubId: string) {
  const logo = await getSetting(clubId, "club.logo");
  return { logo, bytes: logo && (await withClub(clubId, (tx) => readUpload(tx, clubId, logo.file))) };
}

const keyDir = mkdtempSync(join(tmpdir(), "myarc-install-"));
let dropDatabase: () => Promise<void>;

beforeAll(() => {
  const keyPath = join(keyDir, "master");
  writeFileSync(keyPath, generateMasterKey());
  vi.stubEnv("MYARC_KEY_PATH", keyPath);
});
afterAll(() => {
  rmSync(keyDir, { recursive: true, force: true });
  rmSync(uploads.dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
});
// Each test gets an empty database, since an install has exactly one club.
beforeEach(async () => {
  cookieJar.set = [];
  dropDatabase = await useScratchDatabase();
});
afterEach(async () => {
  await dropDatabase();
});

describe("installState", () => {
  it("is needs-install without a club and installed after install", async () => {
    expect(await installState()).toBe("needs-install");
    expect(await install(valid())).toMatchObject({ ok: true });
    expect(await installState()).toBe("installed");
  });

  it("throws rather than report needs-install when the login can't see every club", async () => {
    await withLimitedLogin(async () => {
      await expect(installState()).rejects.toThrow(InstallRoleError);
      await expect(install(valid())).rejects.toThrow(InstallRoleError);
    });
  });
});

describe("install", () => {
  it("creates the club, its settings and an administrator, auditing each step", async () => {
    const result = await install(valid());
    if (!result.ok) throw new Error(JSON.stringify(result));
    const { clubId, personId } = result;
    await withClub(clubId, async (tx) => {
      expect(await tx.select({ name: club.name }).from(club)).toEqual([{ name: "Sample Amateur Radio Club" }]);
      const [admin] = await tx.select().from(person);
      expect(admin).toMatchObject({ id: personId, name: "Sample Administrator", email: "n0call@example.org" });
      const [account] = await tx.select().from(user);
      expect(account).toMatchObject({ id: admin!.userId, email: "n0call@example.org" });
      expect(await can(tx, personId, "admin.settings")).toBe(true);
      const actions = (await tx.select().from(auditEntry).orderBy(asc(auditEntry.seq))).map((e) => e.action);
      expect(actions[0]).toBe("club.create");
      expect(actions.at(-2)).toBe("install.complete");
      expect(actions.at(-1)).toBe("session.create");
      const count = (action: string) => actions.filter((a) => a === action).length;
      expect(count("setting.update")).toBe(6);
      expect(count("role.create")).toBe(4);
      for (const action of ["club.create", "person.create", "user.create", "role.grant", "install.complete", "session.create"]) expect(count(action), action).toBe(1);
      expect(actions).toHaveLength(6 + 4 + 6);
      const [grant] = await tx.select().from(auditEntry).where(eq(auditEntry.action, "role.grant"));
      const [administrator] = await tx.select().from(role).where(eq(role.key, "administrator"));
      expect(grant).toMatchObject({ targetId: administrator!.id, after: { personId } });
    });
    expect(await getSetting(clubId, "club.state")).toBe("AZ");
    expect(await getSetting(clubId, "club.entityType")).toBe("nonprofitCorporation");
    expect(await getSetting(clubId, "club.timeZone")).toBe("America/Phoenix");
    expect(await getSetting(clubId, "club.fiscalYearStart")).toBe(7);
    expect(await getSetting(clubId, "club.colors")).toEqual({ primary: "#8c1d2f", secondary: "#e8b923" });
    const { logo, bytes } = await storedLogo(clubId);
    expect(logo).toEqual({ file: expect.stringMatching(new RegExp(`^${clubId}/logo-.+\\.png$`)), type: "image/png", alt: "Sample club logo" });
    expect(bytes).toEqual(PNG);
    expect(await verifyClub(clubId)).toMatchObject({ ok: true });
  });

  it("signs the new administrator in: one audited session, and a cookie Better Auth reads", async () => {
    const result = await install(valid());
    if (!result.ok) throw new Error(JSON.stringify(result));
    const { clubId, personId, sessionCookie } = result;
    const [admin] = await withClub(clubId, (tx) => tx.select().from(person));
    const [created] = await sessions(clubId);
    expect(await sessions(clubId)).toHaveLength(1);
    expect(created).toMatchObject({ userId: admin!.userId });
    expect(created!.expiresAt.getTime()).toBeGreaterThan(Date.now() + 6 * 24 * 3600_000);
    const [entry] = await withClub(clubId, (tx) => tx.select().from(auditEntry).where(eq(auditEntry.action, "session.create")));
    expect(entry).toMatchObject({ actor: "system", targetType: "user", targetId: admin!.userId, after: { personId, method: "install" } });
    // The default club address is http, so the cookie is Better Auth's plain one, not __Secure-.
    expect(sessionCookie).toEqual({
      name: "better-auth.session_token",
      value: expect.stringMatching(new RegExp(`^${created!.token}\\.[A-Za-z0-9+/]+=*$`)),
      options: { httpOnly: true, secure: false, sameSite: "lax", path: "/", maxAge: 7 * 24 * 3600 },
    });
    expect(await signedInPerson(clubId, cookieHeader(sessionCookie))).toMatchObject({ id: personId, name: "Sample Administrator" });
    // A forged signature is refused.
    const forged = { ...sessionCookie, value: sessionCookie.value.replace(/\.[^.]+$/, ".AAAA") };
    expect(await signedInPerson(clubId, cookieHeader(forged))).toBeNull();
  });

  it("makes the cookie Secure, with Better Auth's __Secure- name, when the club address is https", async () => {
    const result = await install(valid());
    if (!result.ok) throw new Error(JSON.stringify(result));
    const { clubId, personId } = result;
    await setSetting(clubId, "club.address", "https://members.example.org");
    const [admin] = await withClub(clubId, (tx) => tx.select().from(person));
    const cookie = await withClub(clubId, (tx) => createSessionIn(tx, clubId, admin!.userId!));
    expect(cookie).toMatchObject({ name: "__Secure-better-auth.session_token", options: { secure: true, httpOnly: true, sameSite: "lax" } });
    expect(await signedInPerson(clubId, cookieHeader(cookie))).toMatchObject({ id: personId });
  });

  it("leaves colors and logo unset when they are left out", async () => {
    const result = await install({ ...valid(), primaryColor: "", secondaryColor: undefined, logo: undefined });
    if (!result.ok) throw new Error(JSON.stringify(result));
    expect(await getSetting(result.clubId, "club.colors")).toEqual({ primary: "", secondary: "" });
    expect(await getSetting(result.clubId, "club.logo")).toBeNull();
  });

  it.each([
    ["clubName", { clubName: "   " }, "required"],
    ["clubName", { clubName: "x".repeat(201) }, "tooBig"],
    ["state", { state: "PR" }, "invalid"],
    ["state", { state: undefined }, "required"],
    ["entityType", { entityType: "corporation" }, "invalid"],
    ["timeZone", { timeZone: "Mars/Olympus_Mons" }, "invalid"],
    ["fiscalYearStart", { fiscalYearStart: 13 }, "invalid"],
    ["fiscalYearStart", { fiscalYearStart: 1.5 }, "invalid"],
    ["primaryColor", { primaryColor: "red" }, "invalid"],
    ["secondaryColor", { secondaryColor: "#fff" }, "invalid"],
    ["logo", { logo: { type: "image/svg+xml", data: PNG.toString("base64"), alt: "Logo" } }, "invalid"],
    ["logo", { logo: { type: "image/jpeg", data: PNG.toString("base64"), alt: "Logo" } }, "invalid"],
    ["logo", { logo: { type: "image/png", data: Buffer.concat([PNG, Buffer.alloc(256 * 1024)]).toString("base64"), alt: "Logo" } }, "tooBig"],
    ["logoAlt", { logo: { type: "image/png", data: PNG.toString("base64"), alt: " " } }, "required"],
    ["entityType", { entityType: undefined }, "required"],
    ["timeZone", { timeZone: "" }, "required"],
    ["logo", { logo: { type: "image/png", data: "not base64!", alt: "Logo" } }, "invalid"],
    ["logoAlt", { logo: { type: "image/png", data: PNG.toString("base64"), alt: "x".repeat(201) } }, "tooBig"],
    ["adminName", { adminName: "" }, "required"],
    ["adminName", { adminName: "x".repeat(201) }, "tooBig"],
    ["adminEmail", { adminEmail: `${"x".repeat(250)}@example.org` }, "tooBig"],
    ["adminEmail", { adminEmail: "not an email" }, "invalid"],
    ["adminEmail", { adminEmail: undefined }, "required"],
  ])("rejects an invalid %s (%j) with %s and changes nothing", async (field, change, code) => {
    const result = await install({ ...valid(), ...change } as InstallInput);
    expect(result).toEqual({ ok: false, reason: "invalid", errors: [{ field, code }] });
    expect(await installState()).toBe("needs-install");
  });

  it("accepts null for the optional colors and logo", async () => {
    expect(await install({ ...valid(), primaryColor: null, secondaryColor: null, logo: null })).toMatchObject({ ok: true });
  });

  it("reports blank alt text even when the logo itself is invalid", async () => {
    const result = await install({ ...valid(), logo: { type: "image/svg+xml", data: PNG.toString("base64"), alt: "" } });
    expect(result).toEqual({ ok: false, reason: "invalid", errors: [{ field: "logo", code: "invalid" }, { field: "logoAlt", code: "required" }] });
  });

  it("lists every invalid field at once", async () => {
    const result = await install({ ...valid(), clubName: "", adminEmail: "x" });
    expect(result).toMatchObject({ ok: false, errors: [{ field: "clubName" }, { field: "adminEmail" }] });
  });

  it("refuses a second install, valid or not, and changes nothing", async () => {
    const first = await install(valid());
    if (!first.ok) throw new Error(JSON.stringify(first));
    const second = await install({ ...valid(), clubName: "Another Sample Club", adminEmail: "n0call-2@example.org" });
    expect(second).toEqual({ ok: false, reason: "already-installed" });
    expect(await install({ clubName: "" })).toEqual({ ok: false, reason: "already-installed" });
    expect(second).not.toHaveProperty("sessionCookie");
    await withClub(first.clubId, async (tx) => {
      expect(await tx.select().from(person)).toHaveLength(1);
      expect(await tx.select().from(auditEntry).where(eq(auditEntry.action, "session.create"))).toHaveLength(1);
    });
    expect(await sessions(first.clubId)).toHaveLength(1);
  });

  it("creates exactly one club when two installs run at once", async () => {
    const results = await Promise.all([
      install(valid()),
      install({ ...valid(), clubName: "Another Sample Club", adminEmail: "n0call-2@example.org" }),
    ]);
    const winners = results.filter((r) => r.ok);
    expect(winners).toHaveLength(1);
    expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, reason: "already-installed" }]);
    // One session, for the administrator the winning install created.
    const [winner] = winners;
    const [admin] = await withClub(winner!.clubId, (tx) => tx.select().from(person));
    expect((await sessions(winner!.clubId)).map((s) => s.userId)).toEqual([admin!.userId]);
  });

  it("rolls everything back when a step fails, so the installer stays available", async () => {
    failUser.next = true;
    await expect(install(valid())).rejects.toThrow("Sample failure");
    expect(await installState()).toBe("needs-install");
    expect(await install(valid())).toMatchObject({ ok: true });
  });

  it("rolls everything back when the session can't be created", async () => {
    failSession.next = true;
    await expect(install(valid())).rejects.toThrow("Sample session failure");
    expect(await installState()).toBe("needs-install");
    const result = await install(valid());
    if (!result.ok) throw new Error(JSON.stringify(result));
    // Nothing of the failed attempt remains: one person, one user, one session.
    await withClub(result.clubId, async (tx) => {
      expect(await tx.select().from(person)).toHaveLength(1);
      expect(await tx.select().from(user)).toHaveLength(1);
    });
    expect(await sessions(result.clubId)).toHaveLength(1);
  });
});

describe("installClub", () => {
  function form(values: Record<string, string | Blob>) {
    const data = new FormData();
    for (const [key, value] of Object.entries(values)) data.append(key, value);
    return data;
  }
  const fields = {
    clubName: "Sample Amateur Radio Club",
    state: "AZ",
    entityType: "unincorporatedAssociation",
    timeZone: "America/Phoenix",
    fiscalYearStart: "1",
    primaryColor: "",
    secondaryColor: "",
    adminName: "Sample Administrator",
    adminEmail: "n0call@example.org",
  };

  it("installs from the wizard's form fields, with the logo as an uploaded file", async () => {
    const logo = new File([PNG], "logo.png", { type: "image/png" });
    const result = await installClub(null, form({ ...fields, logo, logoAlt: "Sample club logo" }));
    if (!result.ok) throw new Error(JSON.stringify(result));
    expect(await getSetting(result.clubId, "club.fiscalYearStart")).toBe(1);
    const { logo: stored, bytes } = await storedLogo(result.clubId);
    expect(stored).toMatchObject({ type: "image/png", alt: "Sample club logo" });
    expect(bytes).toEqual(PNG);
    await withClub(result.clubId, async (tx) => expect(await tx.select().from(setting)).toHaveLength(6));
  });

  it("sets the session cookie and never returns the token to the browser", async () => {
    const result = await installClub(null, form(fields));
    if (!result.ok) throw new Error(JSON.stringify(result));
    expect(Object.keys(result).sort()).toEqual(["clubId", "ok", "personId"]);
    const [token] = (await sessions(result.clubId)).map((s) => s.token);
    expect(JSON.stringify(result)).not.toContain(token);
    expect(cookieJar.set).toHaveLength(1);
    const [name, value, options] = cookieJar.set[0] as [string, string, Record<string, unknown>];
    expect(name).toBe("better-auth.session_token");
    expect(value.startsWith(`${token}.`)).toBe(true);
    expect(options).toEqual({ httpOnly: true, secure: false, sameSite: "lax", path: "/", maxAge: 7 * 24 * 3600 });
    expect(await signedInPerson(result.clubId, cookieHeader({ name, value }))).toMatchObject({ id: result.personId });
  });

  it("sets no cookie when the install is refused", async () => {
    expect(await installClub(null, form({ ...fields, clubName: "" }))).toMatchObject({ ok: false, reason: "invalid" });
    expect(cookieJar.set).toEqual([]);
    await installClub(null, form(fields));
    cookieJar.set = [];
    expect(await installClub(null, form(fields))).toEqual({ ok: false, reason: "already-installed" });
    expect(cookieJar.set).toEqual([]);
  });

  it("treats an empty file field as no logo and reports invalid fields", async () => {
    const empty = new File([], "", { type: "application/octet-stream" });
    expect(await installClub(null, form({ ...fields, logo: empty, fiscalYearStart: "" }))).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field: "fiscalYearStart", code: "required" }],
    });
  });
});
