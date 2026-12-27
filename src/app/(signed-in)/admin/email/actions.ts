"use server";
import { revalidatePath } from "next/cache";
import { withClub } from "@/db";
import { EmailSettingsError, saveEmailSettings, sendTestEmail, type EmailSettingsField, type TestEmailResult, type Transport } from "@/lib/email/settings";
import { viewer } from "../../viewer";

export type SaveState =
  | { status: "idle" }
  | { status: "saved"; at: number }
  | { status: "invalid"; at: number; fields: EmailSettingsField[] }
  | { status: "forbidden" | "error"; at: number };

export type TestState = { status: "idle" } | (TestEmailResult & { status: "done"; at: number });

const text = (form: FormData, name: string) => String(form.get(name) ?? "");
const transports: readonly string[] = ["none", "smtp", "brevo"];

/** Saves the email settings form; a field the chosen transport doesn't show keeps its saved value. */
export async function saveEmail(_state: SaveState, form: FormData): Promise<SaveState> {
  const { clubId, person } = await viewer();
  const transport = text(form, "transport");
  const portText = text(form, "port").trim();
  const at = Date.now();
  try {
    await withClub(clubId, (tx) =>
      saveEmailSettings(tx, clubId, person.id, {
        transport: (transports.includes(transport) ? transport : "none") as Transport,
        from: { name: text(form, "fromName"), address: text(form, "fromAddress") },
        smtp: { host: text(form, "host"), port: /^\d+$/.test(portText) ? Number(portText) : 0, secure: form.has("secure"), username: text(form, "username") },
        smtpPassword: text(form, "smtpPassword"),
        brevoApiKey: text(form, "brevoApiKey"),
      }),
    );
  } catch (error) {
    if (error instanceof EmailSettingsError) return error.reason === "invalid" ? { status: "invalid", at, fields: error.fields } : { status: "forbidden", at };
    return { status: "error", at };
  }
  revalidatePath("/admin/email");
  return { status: "saved", at };
}

/** Sends the test email through the saved settings to the signed-in person. */
export async function sendTest(): Promise<TestState> {
  const { clubId, person } = await viewer();
  return { status: "done", at: Date.now(), ...(await sendTestEmail(clubId, person.id)) };
}
