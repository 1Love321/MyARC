import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditEntry, club, person, role, withClub } from "@/db";
import { migrate } from "@/db/migrate";
import { grantRole, seedDefaultRoles } from "@/lib/permissions";
import { generateMasterKey } from "@/lib/secrets";
import { getSetting, setSetting } from "@/lib/settings";
import { readUpload } from "@/lib/uploads";
import { BrandingError, saveBranding, type BrandingInput } from "./save";

// Sample data only (CLAUDE.md).
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5f0b1d80000000049454e44ae426082", "hex");
const clubId = randomUUID();
const admin = randomUUID();
const member = randomUUID();
const root = mkdtempSync(join(tmpdir(), "myarc-branding-"));
const valid = (): BrandingInput => ({ clubName: " Sample Radio Club ", callSign: " n0call ", primary: "#8C1D2F", secondary: "", logoAlt: "" });
const settingUpdates = (key: string) =>
  withClub(clubId, (tx) =>
    tx.select().from(auditEntry).where(and(eq(auditEntry.action, "setting.update"), eq(auditEntry.targetId, key))).orderBy(auditEntry.seq),
  );
const save = (personId: string, input: BrandingInput) => withClub(clubId, (tx) => saveBranding(tx, clubId, personId, input));

beforeAll(async () => {
  writeFileSync(join(root, "master"), generateMasterKey());
  process.env.MYARC_KEY_PATH = join(root, "master");
  await migrate();
  await withClub(clubId, async (tx) => {
    await tx.insert(club).values({ id: clubId, name: "Old Name" });
    await seedDefaultRoles(tx, "system");
    await tx.insert(person).values([
      { id: admin, clubId, name: "Sample Administrator" },
      { id: member, clubId, name: "Sample Member" },
    ]);
    for (const [id, key] of [[admin, "administrator"], [member, "member"]] as const) {
      const [found] = await tx.select({ id: role.id }).from(role).where(eq(role.key, key));
      await grantRole(tx, "system", found!.id, { person: id });
    }
  });
  await setSetting(clubId, "uploads.path", join(root, "uploads"));
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
  delete process.env.MYARC_KEY_PATH;
});

describe("saveBranding", () => {
  it("saves the name, the uppercased call sign and lowercase colors, and audits the rename", async () => {
    expect(await save(admin, valid())).toEqual({ ok: true });
    const [row] = await withClub(clubId, (tx) => tx.select().from(club).where(eq(club.id, clubId)));
    expect(row!.name).toBe("Sample Radio Club");
    expect(await getSetting(clubId, "club.callSign")).toBe("N0CALL");
    expect(await getSetting(clubId, "club.colors")).toEqual({ primary: "#8c1d2f", secondary: "" });
    const renames = await withClub(clubId, (tx) => tx.select().from(auditEntry).where(and(eq(auditEntry.action, "club.rename"), eq(auditEntry.targetId, clubId))));
    expect(renames).toMatchObject([{ actor: admin, before: { name: "Old Name" }, after: { name: "Sample Radio Club" } }]);
    expect(await settingUpdates("club.callSign")).toMatchObject([{ actor: admin, after: { value: "N0CALL" } }]);
    expect(await settingUpdates("club.colors")).toMatchObject([{ actor: admin, after: { value: { primary: "#8c1d2f", secondary: "" } } }]);
  });

  it("writes only what changed", async () => {
    const count = () => withClub(clubId, async (tx) => (await tx.select().from(auditEntry)).length);
    const before = await count();
    expect(await save(admin, valid())).toEqual({ ok: true });
    expect(await count()).toBe(before);
  });

  it("stores a new logo on the uploads volume with its alt text, and changes the alt text alone", async () => {
    expect(await save(admin, { ...valid(), logo: { bytes: PNG, type: "image/png" }, logoAlt: "Sample logo" })).toEqual({ ok: true });
    const logo = (await getSetting(clubId, "club.logo"))!;
    expect(logo).toMatchObject({ type: "image/png", alt: "Sample logo" });
    expect(await withClub(clubId, (tx) => readUpload(tx, clubId, logo.file))).toEqual(PNG);
    expect(await save(admin, { ...valid(), logoAlt: "Sample Radio Club logo" })).toEqual({ ok: true });
    expect(await getSetting(clubId, "club.logo")).toEqual({ ...logo, alt: "Sample Radio Club logo" });
    expect((await settingUpdates("club.logo")).map((e) => e.after)).toEqual([{ value: logo }, { value: { ...logo, alt: "Sample Radio Club logo" } }]);
  });

  it("reports each invalid field and changes nothing", async () => {
    const before = await getSetting(clubId, "club.colors");
    const result = await save(admin, {
      clubName: " ",
      callSign: "N0 CALL!",
      primary: "red",
      secondary: "#12345",
      logo: { bytes: Buffer.from("<svg/>"), type: "image/svg+xml" },
      logoAlt: " ",
    });
    expect(result).toEqual({
      ok: false,
      errors: [
        { field: "clubName", code: "required" },
        { field: "callSign", code: "invalid" },
        { field: "primary", code: "invalid" },
        { field: "secondary", code: "invalid" },
        { field: "logo", code: "type" },
        { field: "logoAlt", code: "required" },
      ],
    });
    expect(await getSetting(clubId, "club.colors")).toEqual(before);
    expect(await save(admin, { ...valid(), logo: { bytes: Buffer.concat([PNG, Buffer.alloc(256 * 1024)]), type: "image/png" }, logoAlt: "Logo" })).toEqual({
      ok: false,
      errors: [{ field: "logo", code: "tooBig" }],
    });
  });

  it("refuses someone without admin.settings, changing nothing", async () => {
    await expect(save(member, { ...valid(), clubName: "Taken Over" })).rejects.toThrow(BrandingError);
    const [row] = await withClub(clubId, (tx) => tx.select().from(club).where(eq(club.id, clubId)));
    expect(row!.name).toBe("Sample Radio Club");
  });
});
