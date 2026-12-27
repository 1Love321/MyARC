import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { signedInPerson } from "@/lib/auth";
import { installedClubId } from "@/lib/install";

// One read of the club and the session per request.
const load = cache(async () => {
  const clubId = await installedClubId();
  const person = clubId ? await signedInPerson(clubId, await headers()) : null;
  if (!clubId || !person) redirect("/sign-in");
  return { clubId, person };
});

/**
 * The club and the signed-in person for this request; anyone signed out goes to the sign-in page.
 * Someone who needs strong sign-in without it goes to /account/security (docs/specs/strong-sign-in.md),
 * except on the pages that let them get it, which pass allowWeak.
 */
export async function viewer({ allowWeak = false }: { allowWeak?: boolean | undefined } = {}) {
  const found = await load();
  if (!allowWeak && found.person.needsStrong && !found.person.strong) redirect("/account/security");
  return found;
}
