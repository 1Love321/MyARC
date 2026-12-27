// Sends every page to the first-run wizard until the install has its club, and the wizard to
// sign-in after (P0-03). Once installed, it stays installed, so the answer is remembered.
import { NextResponse, type NextRequest } from "next/server";
import { installState } from "@/lib/install";

let installed = false;

export async function proxy(request: NextRequest) {
  installed ||= (await installState()) === "installed";
  const atWizard = request.nextUrl.pathname === "/install";
  if (!installed && !atWizard) return NextResponse.redirect(new URL("/install", request.url));
  if (installed && atWizard) return NextResponse.redirect(new URL("/sign-in", request.url));
  return NextResponse.next();
}

// Not the app's own files.
export const config = { matcher: ["/((?!_next/|icons/|favicon\\.ico).*)"] };
