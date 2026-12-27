// Sends every page to the first-run wizard until the install has its club, and the wizard to
// sign-in after (P0-03). Once installed, it stays installed, so the answer is remembered.
import { NextResponse, type NextRequest } from "next/server";
import { installState } from "@/lib/install";

let installed = false;

export async function proxy(request: NextRequest) {
  installed ||= (await installState()) === "installed";
  const atWizard = request.nextUrl.pathname === "/install";
  if (!installed && !atWizard) return NextResponse.redirect(new URL("/install", request.url));
  // Only pages move: the wizard's server actions still run, so a second installer hears "already installed".
  if (installed && atWizard && request.method === "GET") return NextResponse.redirect(new URL("/sign-in", request.url));
  return NextResponse.next();
}

// Not the app's own files or its API.
export const config = { matcher: ["/((?!_next/|icons/|api/|favicon\\.ico).*)"] };
