import { passkeyClient } from "@better-auth/passkey/client";
import { createAuthClient } from "better-auth/client";
import { twoFactorClient } from "better-auth/client/plugins";

/** Better Auth in the browser, at this page's own origin (/api/auth). Browser code only; the server side is ./index. */
export const authClient = createAuthClient({ plugins: [passkeyClient(), twoFactorClient()] });

const cancelled = new Set(["REGISTRATION_CANCELLED", "AUTH_CANCELLED", "ERROR_CEREMONY_ABORTED", "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY"]);

/** A WebAuthn prompt the person closed or let time out (SimpleWebAuthn passes NotAllowedError through). */
export function isCancelled(code: string | undefined): boolean {
  return cancelled.has(code ?? "");
}
