import { EmailSendError, type EmailTransport } from "./transport.ts";

export const BREVO_ENDPOINT = "https://api.brevo.com/v3/smtp/email";

/** A Brevo transport: one POST to Brevo's transactional email API per message. */
export function createBrevoTransport(options: { apiKey: string; endpoint?: string }): EmailTransport {
  const endpoint = options.endpoint ?? BREVO_ENDPOINT;
  return {
    async send(message) {
      let response: Response;
      try {
        response = await fetch(endpoint, {
          method: "POST",
          headers: { "api-key": options.apiKey, "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({
            sender: { name: message.from.name || undefined, email: message.from.address },
            to: message.to.map((email) => ({ email })),
            subject: message.subject,
            textContent: message.text,
            htmlContent: message.html,
          }),
          signal: AbortSignal.timeout(30_000),
        });
      } catch (error) {
        throw new EmailSendError(`Brevo could not be reached: ${(error as Error).message}`, { cause: error });
      }
      const body = (await response.json().catch(() => ({}))) as { messageId?: string; code?: string; message?: string };
      if (!response.ok) {
        const detail = [body.code, body.message].filter(Boolean).join(": ") || response.statusText;
        throw new EmailSendError(`Brevo did not accept the message (HTTP ${response.status}): ${detail}`);
      }
      return { providerId: body.messageId ?? null };
    },
  };
}
