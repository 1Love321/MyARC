import { authHandler } from "@/lib/auth";
import { installedClubId } from "@/lib/install";

// Better Auth's routes (P0-07) for the install's club: sign-in codes now, passkeys with #20.
// Before the installer has run there is no club to sign in to.
export const dynamic = "force-dynamic";

async function handle(request: Request): Promise<Response> {
  const clubId = await installedClubId();
  if (!clubId) return new Response(null, { status: 404 });
  return authHandler(clubId, request);
}

export const GET = handle;
export const POST = handle;
