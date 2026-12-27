// System email (P0-13, ADR 0005): render a message from the message files and queue it.
import { createTranslator } from "next-intl";
import { defaultLocale } from "../../i18n/config.ts";
import messages from "../../../messages/en-US.json" with { type: "json" };
import { enqueue } from "../jobs/index.ts";
import { getSetting } from "../settings/index.ts";
import { EMAIL_SEND_JOB, EMAIL_SEND_RETRY, emailSenderFor, emailTransportFor, type EmailJobPayload } from "./job.ts";
import { EmailNotConfiguredError } from "./transport.ts";

export { EmailNotConfiguredError, EmailSendError, type EmailMessage, type EmailTransport } from "./transport.ts";
export { createSmtpTransport } from "./smtp.ts";
export { createBrevoTransport } from "./brevo.ts";
export { emailTransportFor } from "./job.ts";

/** A template is a group under `email` in messages/en-US.json with a `subject` and a `body`. */
export type EmailTemplate = keyof (typeof messages)["email"];

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => ESCAPES[c]!);

/** Renders a template's subject, plain text and HTML (the same text, escaped, in paragraphs); throws if a value is missing. */
export function renderEmail(template: EmailTemplate, values: Record<string, string> = {}) {
  // A missing value throws rather than sending an email whose text is the message key.
  const translate = createTranslator({
    locale: defaultLocale,
    messages,
    namespace: "email",
    onError: (error) => {
      throw error;
    },
  });
  // The template name is checked by its type; the key checker in src/i18n only reads translators named t.
  const message = (part: "subject" | "body") => translate(`${template}.${part}`, values);
  const subject = message("subject");
  const text = message("body");
  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("\n");
  const html = `<!DOCTYPE html>\n<html lang="${defaultLocale}">\n<head><meta charset="utf-8"><title>${escapeHtml(subject)}</title></head>\n<body>\n${paragraphs}\n</body>\n</html>\n`;
  return { subject, text, html };
}

/**
 * Renders the template and queues one email.send job for the club; returns the job ID.
 * Throws EmailNotConfiguredError, and queues nothing, if the club has no transport or from address.
 */
export async function sendEmail(
  clubId: string,
  email: { to: string | string[]; template: EmailTemplate; values?: Record<string, string> },
): Promise<string> {
  if ((await getSetting(clubId, "email.transport")) === "none") {
    throw new EmailNotConfiguredError("The club has not chosen an email transport.");
  }
  await emailSenderFor(clubId);
  const payload: EmailJobPayload = { to: [email.to].flat(), ...renderEmail(email.template, email.values) };
  return enqueue(clubId, EMAIL_SEND_JOB, payload, { retry: EMAIL_SEND_RETRY });
}

/**
 * Renders the template and sends it now through the club's transport, without the job queue,
 * for messages that are only useful at once, such as sign-in codes. Throws EmailNotConfiguredError
 * or EmailSendError.
 */
export async function sendEmailNow(
  clubId: string,
  email: { to: string; template: EmailTemplate; values?: Record<string, string> },
): Promise<void> {
  const transport = await emailTransportFor(clubId);
  const from = await emailSenderFor(clubId);
  await transport.send({ from, to: [email.to], ...renderEmail(email.template, email.values) });
}
