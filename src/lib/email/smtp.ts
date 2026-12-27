import nodemailer from "nodemailer";
import { EmailSendError, type EmailTransport } from "./transport.ts";

export interface SmtpOptions {
  host: string;
  port: number;
  /** TLS from the start (usually port 465); otherwise STARTTLS when the server offers it. */
  secure: boolean;
  /** Empty: send without authentication. */
  username: string;
  password: string;
}

/** An SMTP relay transport, through nodemailer. */
export function createSmtpTransport(options: SmtpOptions): EmailTransport {
  const mailer = nodemailer.createTransport({
    host: options.host,
    port: options.port,
    secure: options.secure,
    ...(options.username ? { auth: { user: options.username, pass: options.password } } : {}),
  });
  return {
    async send(message) {
      try {
        const info = await mailer.sendMail({
          from: { name: message.from.name, address: message.from.address },
          to: message.to,
          subject: message.subject,
          text: message.text,
          html: message.html,
        });
        return { providerId: info.messageId ?? null };
      } catch (error) {
        // nodemailer puts the server's reply in `response`; the password never appears in it.
        const reply = (error as { response?: string }).response ?? (error as Error).message;
        throw new EmailSendError(`The SMTP server did not accept the message: ${reply}`, { cause: error });
      }
    },
  };
}
