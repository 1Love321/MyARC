// The strong sign-in settings screen's server side (docs/specs/strong-sign-in-settings.md). Sample data only.
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditEntry, club, person, role, setting, withClub, type ClubTransaction } from "@/db";
import { migrate } from "@/db/migrate";
import { grantRole, seedDefaultRoles } from "@/lib/permissions";
import { createPosition } from "@/lib/positions";
import { getSetting, setSetting } from "@/lib/settings";
import { readStrongSignInView, saveStrongSignIn, StrongSignInSettingsError } from "./strong-settings.ts";

const clubId = randomUUID();
const otherClub = randomUUID();
const admin = randomUUID();
const treasurer = randomUUID();

const inClub = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubId, fn);
const save = (personId: string, roles: string[], positions: string[]) => inClub((tx) => saveStrongSignIn(tx, clubId, personId, { roles, positions }));
const view = () => inClub((tx) => readStrongSignInView(tx, clubId));
const audits = () =>
  inClub((tx) =>
    tx
      .select()
      .from(auditEntry)
      .where(and(eq(auditEntry.clubId, clubId), eq(auditEntry.action, "setting.update"), eq(auditEntry.targetId, "auth.strongSignIn")))
      .orderBy(auditEntry.seq),
  );
const refusal = async (promise: Promise<unknown>) => {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(StrongSignInSettingsError);
  return (error as StrongSignInSettingsError).reason;
};

beforeAll(async () => {
  await migrate();
  for (const id of [clubId, otherClub]) {
    await withClub(id, async (tx) => {
      await tx.insert(club).values({ id, name: "Sample Radio Club" });
      await seedDefaultRoles(tx, "system");
    });
  }
  await inClub(async (tx) => {
    await tx.insert(person).values([
      { id: admin, clubId, name: "Alice N0CALL" },
      { id: treasurer, clubId, name: "Bob N0CALL" },
    ]);
    for (const [personId, key] of [[admin, "administrator"], [treasurer, "treasurer"]] as const) {
      const [found] = await tx.select({ id: role.id }).from(role).where(and(eq(role.clubId, clubId), eq(role.key, key)));
      await grantRole(tx, "system", found!.id, { person: personId });
    }
    await createPosition(tx, "system", "President");
    await createPosition(tx, "system", "Treasurer");
  });
  await withClub(otherClub, (tx) => createPosition(tx, "system", "Net Manager"));
});

afterAll(async () => {
  for (const id of [clubId, otherClub]) await withClub(id, (tx) => tx.delete(setting).where(eq(setting.clubId, id)));
});

describe("readStrongSignInView", () => {
  it("lists the club's roles but administrator, and its positions, checked from the default", async () => {
    const { roles, positions } = await view();
    expect(roles.map((r) => [r.value, r.checked, r.missing])).toEqual([
      ["treasurer", true, false],
      ["membershipManager", false, false],
      ["member", false, false],
    ]);
    // Another club's positions are not offered.
    expect(positions.map((p) => [p.value, p.checked, p.missing])).toEqual([
      ["President", false, false],
      ["Treasurer", true, false],
    ]);
  });

  it("matches positions without case and keeps saved names the club no longer has, marked", async () => {
    await setSetting(clubId, "auth.strongSignIn", { roles: ["administrator", "oldRole"], positions: ["president", "Secretary"] });
    const { roles, positions } = await view();
    expect(roles.find((r) => r.value === "oldRole")).toEqual({ value: "oldRole", name: null, checked: true, missing: true });
    expect(roles.find((r) => r.value === "treasurer")?.checked).toBe(false);
    expect(positions.map((p) => [p.value, p.checked, p.missing])).toEqual([
      ["President", true, false],
      ["Treasurer", false, false],
      ["Secretary", true, true],
    ]);
  });
});

describe("saveStrongSignIn", () => {
  it("refuses someone without admin.settings and changes nothing", async () => {
    const before = await getSetting(clubId, "auth.strongSignIn");
    expect(await refusal(save(treasurer, ["administrator"], []))).toBe("forbidden");
    expect(await getSetting(clubId, "auth.strongSignIn")).toEqual(before);
  });

  it("refuses a value without the administrator role and changes nothing", async () => {
    const before = await getSetting(clubId, "auth.strongSignIn");
    expect(await refusal(save(admin, ["treasurer"], ["Treasurer"]))).toBe("administrator");
    expect(await refusal(save(admin, [], []))).toBe("administrator");
    expect(await getSetting(clubId, "auth.strongSignIn")).toEqual(before);
  });

  it("refuses a role or position that isn't the club's and isn't saved", async () => {
    const before = await getSetting(clubId, "auth.strongSignIn");
    expect(await refusal(save(admin, ["administrator", "superuser"], []))).toBe("unknown");
    expect(await refusal(save(admin, ["administrator"], ["Net Manager"]))).toBe("unknown");
    expect(await getSetting(clubId, "auth.strongSignIn")).toEqual(before);
  });

  it("saves the choice in the club's spelling, audited with the administrator as actor", async () => {
    const before = (await audits()).length;
    expect(await save(admin, ["administrator", "membershipManager"], ["treasurer", "Secretary"])).toEqual({ changed: true });
    expect(await getSetting(clubId, "auth.strongSignIn")).toEqual({ roles: ["administrator", "membershipManager"], positions: ["Treasurer", "Secretary"] });
    const entries = await audits();
    expect(entries).toHaveLength(before + 1);
    expect(entries.at(-1)).toMatchObject({ actor: admin, after: { value: { roles: ["administrator", "membershipManager"], positions: ["Treasurer", "Secretary"] } } });
  });

  it("writes nothing when the choice is unchanged, in any order", async () => {
    const before = (await audits()).length;
    expect(await save(admin, ["membershipManager", "administrator"], ["Secretary", "Treasurer"])).toEqual({ changed: false });
    expect(await audits()).toHaveLength(before);
  });

  it("drops a saved name the club no longer has once it is unchecked", async () => {
    expect(await save(admin, ["administrator"], ["Treasurer"])).toEqual({ changed: true });
    expect(await getSetting(clubId, "auth.strongSignIn")).toEqual({ roles: ["administrator"], positions: ["Treasurer"] });
    expect(await refusal(save(admin, ["administrator"], ["Secretary"]))).toBe("unknown");
  });
});
