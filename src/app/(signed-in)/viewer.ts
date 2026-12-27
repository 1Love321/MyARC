import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { signedInPerson } from "@/lib/auth";
import { installedClubId } from "@/lib/install";

/** The club and the signed-in person for this request; anyone signed out goes to the sign-in page. */
export const viewer = cache(async () => {
  const clubId = await installedClubId();
  const person = clubId ? await signedInPerson(clubId, await headers()) : null;
  if (!clubId || !person) redirect("/sign-in");
  return { clubId, person };
});
