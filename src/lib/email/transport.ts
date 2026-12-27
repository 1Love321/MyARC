/** One finished email, ready for a transport (P0-13, ADR 0005). */
export interface EmailMessage {
  from: { name: string; address: string };
  to: string[];
  subject: string;
  text: string;
  html: string;
}

/** Delivers email through a provider: an SMTP relay or Brevo. */
export interface EmailTransport {
  /** Sends the message; resolves with the provider's message ID, rejects with EmailSendError. */
  send(message: EmailMessage): Promise<{ providerId: string | null }>;
}

/** The provider refused or could not take the message. The message holds the provider's answer. */
export class EmailSendError extends Error {
  override name = "EmailSendError";
}

/** The club has not chosen a transport or a from address yet. */
export class EmailNotConfiguredError extends Error {
  override name = "EmailNotConfiguredError";
}
