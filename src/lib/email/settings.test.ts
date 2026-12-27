import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { SMTPServer } from "smtp-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditEntry, club, person, role, withClub } from "@/db";
import { migrate } from "@/db/migrate";
import { grantRole, seedDefaultRoles } from "@/lib/permissions";
import { generateMasterKey } from "@/lib/secrets";
import { getSetting, setSetting } from "@/lib/settings";
import { EmailSettingsError, readEmailSettings, saveEmailSettings, sendTestEmail, type EmailSettingsInput } from "./settings";

// Sample data only; nothing leaves this machine.
const PASSWORD = "sample-smtp-password-N0CALL";
const received: { to: string[]; raw: string }[] = [];
const smtp = new SMTPServer({
  disabledCommands: ["STARTTLS"],
  allowInsecureAuth: true,
  authOptional: true,
  logger: false,
  onAuth(auth, _session, callback) {
    if (auth.username === "n0call" && auth.password === PASSWORD) callback(null, { user: auth.username });
    else callback(new Error("Invalid username or password"));
  },
  onData(stream, session, callback) {
    let raw = "";
    stream.on("data", (chunk: Buffer) => (raw += chunk));
    stream.on("end", () => {
      received.push({ to: session.envelope.rcptTo.map((r) => r.address), raw });
      callback();
    });
  },
});

const clubId = randomUUID();
const admin = randomUUID();
const member = randomUUID();
const keyDir = mkdtempSync(join(tmpdir(), "myarc-email-settings-"));
let port = 0;

const smtpInput = (overrides: Partial<EmailSettingsInput> = {}): EmailSettingsInput => ({
  transport: "smtp",
  from: { name: "Sample Club", address: "club@example.org" },
  smtp: { host: "127.0.0.1", port, secure: false, username: "n0call" },
  smtpPassword: PASSWORD,
  brevoApiKey: "",
  ...overrides,
});
const save = (personId: string, input: EmailSettingsInput) => withClub(clubId, (tx) => saveEmailSettings(tx, clubId, personId, input));
const audits = () =>
  withClub(clubId, (tx) => tx.select().from(auditEntry).where(and(eq(auditEntry.clubId, clubId), eq(auditEntry.action, "setting.update"))));

beforeAll(async () => {
  await new Promise<void>((resolve) => smtp.listen(0, "127.0.0.1", resolve));
  port = (smtp.server.address() as AddressInfo).port;
  const keyPath = join(keyDir, "master");
  writeFileSync(keyPath, generateMasterKey());
  process.env.MYARC_KEY_PATH = keyPath;
  await migrate();
  await withClub(clubId, async (tx) => {
    await tx.insert(club).values({ id: clubId, name: "Sample Club" });
    await seedDefaultRoles(tx, "system");
    await tx.insert(person).values([
      { id: admin, clubId, name: "Alice N0CALL", email: "alice-n0call@example.org" },
      { id: member, clubId, name: "Bob N0CALL", email: "bob-n0call@example.org" },
    ]);
    const [administrator] = await tx.select({ id: role.id }).from(role).where(eq(role.key, "administrator"));
    await grantRole(tx, "system", administrator!.id, { person: admin });
  });
});

afterAll(async () => {
  await new Promise<void>((resolve) => smtp.close(() => resolve()));
  delete process.env.MYARC_KEY_PATH;
  rmSync(keyDir, { recursive: true, force: true });
});

describe("email settings", () => {
  it("refuses someone without admin.settings and changes nothing", async () => {
    await expect(save(member, smtpInput())).rejects.toMatchObject({ reason: "forbidden" });
    expect(await getSetting(clubId, "email.transport")).toBe("none");
    expect(await sendTestEmail(clubId, member)).toEqual({ ok: false, reason: "forbidden" });
  });

  it("says to set up a transport before a test", async () => {
    expect(await sendTestEmail(clubId, admin)).toEqual({ ok: false, reason: "notConfigured", transport: "none" });
  });

  it("names each invalid field and saves nothing", async () => {
    const error = await save(admin, smtpInput({ from: { name: "", address: "not-an-address" }, smtp: { host: " ", port: 0, secure: false, username: "" } })).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(EmailSettingsError);
    expect((error as EmailSettingsError).fields.sort()).toEqual(["fromAddress", "host", "port"]);
    const brevo = await save(admin, smtpInput({ transport: "brevo", brevoApiKey: "" })).catch((e: unknown) => e);
    expect((brevo as EmailSettingsError).fields).toEqual(["brevoApiKey"]);
    expect(await getSetting(clubId, "email.transport")).toBe("none");
  });

  it("saves SMTP settings, shows only whether the password is saved, and audits without secret values", async () => {
    await save(admin, smtpInput());
    const view = await withClub(clubId, (tx) => readEmailSettings(tx, clubId));
    expect(view).toEqual({
      transport: "smtp",
      from: { name: "Sample Club", address: "club@example.org" },
      smtp: { host: "127.0.0.1", port, secure: false, username: "n0call" },
      smtpPasswordSaved: true,
      brevoApiKeySaved: false,
    });
    expect(JSON.stringify(view)).not.toContain(PASSWORD);
    const entries = await audits();
    expect(entries.map((e) => e.targetId).sort()).toEqual(["email.from", "email.smtp", "email.smtpPassword", "email.transport"]);
    expect(entries.every((e) => e.actor === admin)).toBe(true);
    const password = entries.find((e) => e.targetId === "email.smtpPassword")!;
    expect([password.before, password.after]).toEqual([null, null]);
    expect(JSON.stringify(entries)).not.toContain(PASSWORD);
  });

  it("keeps the saved password when the field is blank and writes nothing unchanged", async () => {
    const before = (await audits()).length;
    await save(admin, smtpInput({ smtpPassword: "" }));
    expect(await getSetting(clubId, "email.smtpPassword")).toBe(PASSWORD);
    await save(admin, smtpInput());
    expect((await audits()).length).toBe(before);
  });

  it("sends the sample to the administrator through the saved settings", async () => {
    expect(await sendTestEmail(clubId, admin)).toEqual({ ok: true, to: "alice-n0call@example.org" });
    const last = received.at(-1)!;
    expect(last.to).toEqual(["alice-n0call@example.org"]);
    expect(last.raw).toContain("Test email from Sample Club");
  });

  it("shows the provider's answer, without the password, when sending fails", async () => {
    await setSetting(clubId, "email.smtpPassword", "wrong-N0CALL");
    const result = await sendTestEmail(clubId, admin);
    expect(result).toMatchObject({ ok: false, reason: "sendFailed", transport: "smtp" });
    expect("detail" in result && result.detail).toMatch(/Invalid username or password/);
    expect(JSON.stringify(result)).not.toContain("wrong-N0CALL");
  });

  it("saves a Brevo key once, keeps it when the field is blank, and audits it without values", async () => {
    const KEY = "xkeysib-sample-N0CALL";
    await save(admin, smtpInput({ transport: "brevo", smtpPassword: "", brevoApiKey: KEY }));
    await save(admin, smtpInput({ transport: "brevo", smtpPassword: "", brevoApiKey: "" }));
    expect(await getSetting(clubId, "email.brevoApiKey")).toBe(KEY);
    expect((await withClub(clubId, (tx) => readEmailSettings(tx, clubId))).brevoApiKeySaved).toBe(true);
    const entries = (await audits()).filter((e) => e.targetId === "email.brevoApiKey");
    expect(entries.map((e) => [e.before, e.after])).toEqual([[null, null]]);
    expect(JSON.stringify(await audits())).not.toContain(KEY);
  });

  it("switching to not set up keeps the other values", async () => {
    await save(admin, smtpInput({ transport: "none", smtpPassword: "" }));
    expect(await getSetting(clubId, "email.transport")).toBe("none");
    expect((await getSetting(clubId, "email.smtp")).host).toBe("127.0.0.1");
  });
});
