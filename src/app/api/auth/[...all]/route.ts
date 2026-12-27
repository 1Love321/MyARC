import { handleAuthRequest } from "@/lib/auth";

// Better Auth's routes (P0-07): sign-in codes now, passkeys with #20.
export const dynamic = "force-dynamic";

export const GET = handleAuthRequest;
export const POST = handleAuthRequest;
