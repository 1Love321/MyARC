// The email settings screen's server side (P0-13): read, check and save the club's email settings, and send a test.
import { isDeepStrictEqual } from "node:util";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { club, person, withClub, type ClubTransaction } from "../../db/index.ts";
import { can } from "../permissions/index.ts";
import { readSetting, writeSetting, type SettingKey } from "../settings/index.ts";
import { sendEmailNow } from "./index.ts";
import { EmailNotConfiguredError, EmailSendError } from "./transport.ts";

export type Transport = "none" | "smtp" | "brevo";

/** What the screen shows: every value except the secrets, which show only whether one is saved. */
export interface EmailSettingsView {
  transport: Transport;
  from: { name: string; address: string };
  smtp: { host: string; port: number; secure: boolean; username: string };
  smtpPasswordSaved: boolean;
  brevoApiKeySaved: boolean;
}

/** What the screen saves. A blank password or API key keeps the saved one. */
export interface EmailSettingsInput extends Omit<EmailSettingsView, "smtpPasswordSaved" | "brevoApiKeySaved"> {
  smtpPassword: string;
  brevoApiKey: string;
}

export type EmailSettingsField = "fromName" | "fromAddress" | "host" | "port" | "username" | "brevoApiKey";

/** The save was refused (`forbidden`) or fields are invalid (`invalid`, naming them); nothing was saved. */
export class EmailSettingsError extends Error {
  override name = "EmailSettingsError";
  constructor(
    readonly reason: "forbidden" | "invalid",
    readonly fields: EmailSettingsField[] = [],
  ) {
    super(reason === "forbidden" ? "Changing email settings needs the admin.settings permission" : `Invalid fields: ${fields.join(", ")}`);
  }
}

export type TestEmailResult =
  | { ok: true; to: string }
  | { ok: false; reason: "forbidden" | "noEmail" }
  | { ok: false; reason: "notConfigured"; transport: Transport }
  | { ok: false; reason: "sendFailed"; transport: Transport; detail: string };

const readTransport = async (tx: ClubTransaction, clubId: string) => (await readSetting(tx, clubId, "email.transport")) as Transport;

export async function readEmailSettings(tx: ClubTransaction, clubId: string): Promise<EmailSettingsView> {
  return {
    transport: await readTransport(tx, clubId),
    from: await readSetting(tx, clubId, "email.from"),
    smtp: await readSetting(tx, clubId, "email.smtp"),
    smtpPasswordSaved: (await readSetting(tx, clubId, "email.smtpPassword")) !== "",
    brevoApiKeySaved: (await readSetting(tx, clubId, "email.brevoApiKey")) !== "",
  };
}

const checks: Record<EmailSettingsField, z.ZodType> = {
  fromName: z.string().max(200),
  fromAddress: z.email().max(254),
  host: z.string().trim().min(1).max(255),
  port: z.number().int().min(1).max(65535),
  username: z.string().max(255),
  brevoApiKey: z.string().trim().min(1),
};

/** Checks the input and saves what changed, audited with the person as actor; throws EmailSettingsError. */
export async function saveEmailSettings(tx: ClubTransaction, clubId: string, personId: string, input: EmailSettingsInput): Promise<void> {
  if (!(await can(tx, personId, "admin.settings"))) throw new EmailSettingsError("forbidden");
  const { transport } = input;
  const brevoApiKey = input.brevoApiKey.trim() || (await readSetting(tx, clubId, "email.brevoApiKey"));
  const values: Partial<Record<EmailSettingsField, unknown>> =
    transport === "smtp"
      ? { fromName: input.from.name, fromAddress: input.from.address.trim(), host: input.smtp.host, port: input.smtp.port, username: input.smtp.username }
      : transport === "brevo"
        ? { fromName: input.from.name, fromAddress: input.from.address.trim(), brevoApiKey }
        : {};
  const invalid = (Object.keys(values) as EmailSettingsField[]).filter((field) => !checks[field].safeParse(values[field]).success);
  if (invalid.length) throw new EmailSettingsError("invalid", invalid);

  const changes: [SettingKey, unknown][] = [["email.transport", transport]];
  if (transport !== "none") changes.push(["email.from", { name: input.from.name.trim(), address: input.from.address.trim() }]);
  if (transport === "smtp") {
    changes.push(["email.smtp", { ...input.smtp, host: input.smtp.host.trim(), username: input.smtp.username.trim() }]);
    if (input.smtpPassword) changes.push(["email.smtpPassword", input.smtpPassword]);
  }
  if (transport === "brevo" && input.brevoApiKey.trim()) changes.push(["email.brevoApiKey", input.brevoApiKey.trim()]);
  for (const [key, value] of changes) {
    if (isDeepStrictEqual(await readSetting(tx, clubId, key), value)) continue;
    await writeSetting(tx, clubId, key, value as never, personId);
  }
}

/** Sends the email.test sample now, through the saved settings, to the person's own address. */
export async function sendTestEmail(clubId: string, personId: string): Promise<TestEmailResult> {
  const found = await withClub(clubId, async (tx) => {
    if (!(await can(tx, personId, "admin.settings"))) return null;
    const [me] = await tx.select({ email: person.email }).from(person).where(and(eq(person.clubId, clubId), eq(person.id, personId)));
    const [row] = await tx.select({ name: club.name }).from(club).where(eq(club.id, clubId));
    return { to: me?.email ?? "", clubName: row?.name ?? "", transport: await readTransport(tx, clubId) };
  });
  if (!found) return { ok: false, reason: "forbidden" };
  const { to, clubName, transport } = found;
  if (transport === "none") return { ok: false, reason: "notConfigured", transport };
  if (!to) return { ok: false, reason: "noEmail" };
  try {
    await sendEmailNow(clubId, { to, template: "test", values: { clubName } });
    return { ok: true, to };
  } catch (error) {
    if (error instanceof EmailNotConfiguredError) return { ok: false, reason: "notConfigured", transport };
    if (error instanceof EmailSendError) return { ok: false, reason: "sendFailed", transport, detail: error.message };
    throw error;
  }
}
