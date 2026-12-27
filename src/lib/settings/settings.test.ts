import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { auditEntry, club, setting, withClub } from "@/db";
import { migrate } from "@/db/migrate";
import { encryptSecret, generateMasterKey } from "@/lib/secrets";
import { createSettings, defineSetting, getSetting, SettingValueError, UnknownSettingError } from ".";
import { settingRegistry } from "./registry";

// A registry that exists only for these tests, so they don't depend on the app's settings.
const testRegistry = {
  "test.greeting": defineSetting({ schema: z.string().min(1), default: "73", secret: false }),
  "test.limits": defineSetting({
    schema: z.object({ max: z.number().int().positive() }),
    default: { max: 10 },
    secret: false,
  }),
  "test.apiKey": defineSetting({ schema: z.string(), default: "", secret: true }),
};
const settings = createSettings(testRegistry);

const clubA = randomUUID();
const clubB = randomUUID();
const keyDir = mkdtempSync(join(tmpdir(), "myarc-settings-"));

function rows(clubId: string) {
  return withClub(clubId, (tx) => tx.select().from(setting).where(eq(setting.clubId, clubId)));
}

beforeAll(async () => {
  const keyPath = join(keyDir, "master");
  writeFileSync(keyPath, generateMasterKey());
  process.env.MYARC_KEY_PATH = keyPath;
  await migrate();
  for (const id of [clubA, clubB]) {
    await withClub(id, (tx) => tx.insert(club).values({ id, name: "Sample Club" }));
  }
});

afterAll(async () => {
  for (const id of [clubA, clubB]) {
    // The clubs stay: their audit entries are append-only, and the trigger blocks deleting them.
    await withClub(id, (tx) => tx.delete(setting).where(eq(setting.clubId, id)));
  }
  delete process.env.MYARC_KEY_PATH;
  rmSync(keyDir, { recursive: true, force: true });
});

describe("registry", () => {
  it.each(Object.entries(settingRegistry))("%s has a default that passes its schema", (_key, definition) => {
    expect(definition.schema.safeParse(definition.default).success).toBe(true);
  });

  it("has club.timeZone, not secret, defaulting to UTC", async () => {
    expect(settingRegistry["club.timeZone"].secret).toBe(false);
    expect(await getSetting(clubA, "club.timeZone")).toBe("UTC");
    expect(settingRegistry["club.timeZone"].schema.safeParse("America/Phoenix").success).toBe(true);
    expect(settingRegistry["club.timeZone"].schema.safeParse("Mars/Olympus").success).toBe(false);
  });

  it("rejects a default that fails its schema", () => {
    expect(() => defineSetting({ schema: z.number().positive(), default: -1, secret: false })).toThrow(
      SettingValueError,
    );
  });
});

describe("setting table", () => {
  it("has jsonb value, non-null boolean is_secret and is unique on (club_id, key)", () => {
    const config = getTableConfig(setting);
    const column = (name: string) => config.columns.find((c) => c.name === name);
    expect(column("value")?.getSQLType()).toBe("jsonb");
    expect(column("value")?.notNull).toBe(true);
    expect(column("key")?.getSQLType()).toBe("text");
    expect(column("is_secret")?.getSQLType()).toBe("boolean");
    expect(column("is_secret")?.notNull).toBe(true);
    expect(config.uniqueConstraints.map((u) => u.columns.map((c) => c.name))).toContainEqual(["club_id", "key"]);
  });
});

describe("getSetting and setSetting", () => {
  it("returns the default when the club has no value", async () => {
    expect(await settings.getSetting(clubA, "test.greeting")).toBe("73");
    expect(await settings.getSetting(clubA, "test.limits")).toEqual({ max: 10 });
  });

  it("stores a valid value and returns it, replacing an earlier one", async () => {
    await settings.setSetting(clubA, "test.limits", { max: 5 });
    await settings.setSetting(clubA, "test.limits", { max: 7 });
    expect(await settings.getSetting(clubA, "test.limits")).toEqual({ max: 7 });
    const stored = (await rows(clubA)).filter((r) => r.key === "test.limits");
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ value: { max: 7 }, isSecret: false });
  });

  it("rejects an invalid value and changes nothing", async () => {
    await settings.setSetting(clubA, "test.greeting", "CQ");
    await expect(settings.setSetting(clubA, "test.greeting", "")).rejects.toThrow(SettingValueError);
    // @ts-expect-error: a number is not a valid greeting
    await expect(settings.setSetting(clubA, "test.greeting", 5)).rejects.toThrow(SettingValueError);
    expect(await settings.getSetting(clubA, "test.greeting")).toBe("CQ");
  });

  it("rejects a key that is not in the registry", async () => {
    // @ts-expect-error: unknown keys don't type-check
    await expect(settings.getSetting(clubA, "test.unknown")).rejects.toThrow(UnknownSettingError);
    // @ts-expect-error: unknown keys don't type-check
    await expect(settings.setSetting(clubA, "test.unknown", "x")).rejects.toThrow(UnknownSettingError);
    // A key inherited from Object.prototype is not a setting either.
    // @ts-expect-error: unknown keys don't type-check
    await expect(settings.getSetting(clubA, "toString")).rejects.toThrow(UnknownSettingError);
    expect((await rows(clubA)).map((r) => r.key)).not.toContain("test.unknown");
  });

  it("keeps each club's values apart", async () => {
    await settings.setSetting(clubA, "test.greeting", "From A");
    expect(await settings.getSetting(clubB, "test.greeting")).toBe("73");
    expect(await rows(clubB)).toEqual([]);
  });

  it("throws when a stored value no longer passes the schema", async () => {
    await withClub(clubB, (tx) => tx.insert(setting).values({ clubId: clubB, key: "test.limits", value: { max: -1 } }));
    await expect(settings.getSetting(clubB, "test.limits")).rejects.toThrow(SettingValueError);
    await withClub(clubB, (tx) => tx.delete(setting).where(and(eq(setting.clubId, clubB), eq(setting.key, "test.limits"))));
  });
});

function auditFor(clubId: string, key: string) {
  return withClub(clubId, (tx) =>
    tx
      .select()
      .from(auditEntry)
      .where(and(eq(auditEntry.clubId, clubId), eq(auditEntry.targetId, key)))
      .orderBy(auditEntry.seq),
  );
}

describe("audit log", () => {
  it("records each change with the actor and the before and after values", async () => {
    await settings.setSetting(clubB, "test.greeting", "QRZ", { actor: "person-sample-1" });
    await settings.setSetting(clubB, "test.greeting", "QRT");
    const entries = await auditFor(clubB, "test.greeting");
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      actor: "person-sample-1",
      action: "setting.update",
      targetType: "setting",
      targetId: "test.greeting",
      before: null,
      after: { value: "QRZ" },
    });
    expect(entries[1]).toMatchObject({ actor: "system", before: { value: "QRZ" }, after: { value: "QRT" } });
  });

  it("keeps one chain of before values when two first writes race", async () => {
    await Promise.all([
      settings.setSetting(clubB, "test.limits", { max: 1 }),
      settings.setSetting(clubB, "test.limits", { max: 2 }),
    ]);
    const entries = await auditFor(clubB, "test.limits");
    expect(entries).toHaveLength(2);
    expect(entries[0]!.before).toBeNull();
    expect(entries[1]!.before).toEqual(entries[0]!.after);
    await withClub(clubB, (tx) => tx.delete(setting).where(and(eq(setting.clubId, clubB), eq(setting.key, "test.limits"))));
  });

  it("hides the values when the earlier row was secret", async () => {
    const sealed = encryptSecret(JSON.stringify("old-N0CALL-value"));
    await withClub(clubB, (tx) =>
      tx.insert(setting).values({ clubId: clubB, key: "test.greeting2", value: sealed, isSecret: true }),
    );
    const changed = createSettings({
      "test.greeting2": defineSetting({ schema: z.string(), default: "", secret: false }),
    });
    await changed.setSetting(clubB, "test.greeting2", "now public");
    const [entry] = await auditFor(clubB, "test.greeting2");
    expect(entry).toMatchObject({ before: null, after: null });
    await withClub(clubB, (tx) => tx.delete(setting).where(and(eq(setting.clubId, clubB), eq(setting.key, "test.greeting2"))));
  });

  it("writes no audit entry when the value is rejected", async () => {
    const before = (await auditFor(clubB, "test.greeting")).length;
    await expect(settings.setSetting(clubB, "test.greeting", "")).rejects.toThrow(SettingValueError);
    expect(await auditFor(clubB, "test.greeting")).toHaveLength(before);
  });
});

describe("secret settings", () => {
  const plain = "sk_sample_N0CALL_secret";

  it("stores the value encrypted and decrypts it on read", async () => {
    await settings.setSetting(clubA, "test.apiKey", plain);
    const stored = (await rows(clubA)).find((r) => r.key === "test.apiKey");
    expect(stored?.isSecret).toBe(true);
    expect(typeof stored?.value).toBe("string");
    expect(stored?.value as string).toMatch(/^v1:/);
    expect(JSON.stringify(stored)).not.toContain(plain);
    expect(await settings.getSetting(clubA, "test.apiKey")).toBe(plain);
    await settings.setSetting(clubA, "test.apiKey", `${plain}-2`);
    const entries = await auditFor(clubA, "test.apiKey");
    expect(entries).toHaveLength(2);
    for (const entry of entries) expect(entry).toMatchObject({ before: null, after: null });
    expect(JSON.stringify(entries)).not.toContain(plain);
    expect(await settings.getSetting(clubA, "test.apiKey")).toBe(`${plain}-2`);
  });

  it("never puts a rejected secret in the error message", async () => {
    const strict = createSettings({
      "test.pin": defineSetting({ schema: z.string().regex(/^\d{4}$/), default: "0000", secret: true }),
    });
    const error = await strict.setSetting(clubA, "test.pin", "not-a-pin-9876").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SettingValueError);
    expect(String((error as Error).message)).not.toContain("not-a-pin-9876");
  });

  it("doesn't leak a decrypted value that isn't JSON", async () => {
    const sealed = encryptSecret("raw-N0CALL-secret");
    await withClub(clubB, (tx) =>
      tx.insert(setting).values({ clubId: clubB, key: "test.apiKey", value: sealed, isSecret: true }),
    );
    const error = await settings.getSetting(clubB, "test.apiKey").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SettingValueError);
    expect(String((error as Error).message)).not.toContain("N0CALL");
    await withClub(clubB, (tx) => tx.delete(setting).where(and(eq(setting.clubId, clubB), eq(setting.key, "test.apiKey"))));
  });
});
