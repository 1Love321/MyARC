// The email.send job (P0-13): the worker delivers a rendered message through the club's transport.
import type { JobHandler, RetryPolicy } from "../jobs/index.ts";
import { getSetting } from "../settings/index.ts";
import { createBrevoTransport } from "./brevo.ts";
import { createSmtpTransport } from "./smtp.ts";
import { EmailNotConfiguredError, type EmailTransport } from "./transport.ts";

export const EMAIL_SEND_JOB = "email.send";
export const EMAIL_SEND_RETRY: RetryPolicy = { limit: 5, delaySeconds: 60, backoff: true };

/** What an email.send job carries: the finished message, without the sender. */
export interface EmailJobPayload {
  to: string[];
  subject: string;
  text: string;
  html: string;
}

/** The transport the club's settings choose. `brevoEndpoint` is for tests. */
export async function emailTransportFor(clubId: string, options: { brevoEndpoint?: string } = {}): Promise<EmailTransport> {
  const transport = await getSetting(clubId, "email.transport");
  if (transport === "smtp") {
    const smtp = await getSetting(clubId, "email.smtp");
    if (!smtp.host) throw new EmailNotConfiguredError("The club's SMTP server has no host.");
    return createSmtpTransport({ ...smtp, password: await getSetting(clubId, "email.smtpPassword") });
  }
  if (transport === "brevo") {
    const apiKey = await getSetting(clubId, "email.brevoApiKey");
    if (!apiKey) throw new EmailNotConfiguredError("The club has no Brevo API key.");
    return createBrevoTransport({ apiKey, ...(options.brevoEndpoint ? { endpoint: options.brevoEndpoint } : {}) });
  }
  throw new EmailNotConfiguredError("The club has not chosen an email transport.");
}

/** The club's from address; throws EmailNotConfiguredError when it has none. */
export async function emailSenderFor(clubId: string): Promise<{ name: string; address: string }> {
  const from = await getSetting(clubId, "email.from");
  if (!from.address) throw new EmailNotConfiguredError("The club has no from address for email.");
  return from;
}

/** Builds the email.send handler. The worker uses the default; tests pass a local Brevo endpoint. */
export function createEmailSendHandler(options: { brevoEndpoint?: string } = {}): JobHandler<EmailJobPayload> {
  // The settings are read through their own transactions and nothing is written, so the job's
  // transaction stays idle while the provider answers.
  return async ({ clubId, payload }) => {
    const transport = await emailTransportFor(clubId, options);
    await transport.send({ from: await emailSenderFor(clubId), ...payload });
  };
}
