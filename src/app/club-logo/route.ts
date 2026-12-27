import { withClub } from "@/db";
import { installedClubId } from "@/lib/install";
import { readSetting } from "@/lib/settings";
import { readUpload } from "@/lib/uploads";

// The installed club's logo from the uploads volume (P0-06), for the sign-in page and the app shell.
// Public, like the sign-in page. Pages ask for /club-logo?v=<file> so a new logo is never a cached old one.
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const clubId = await installedClubId();
  const found = clubId
    ? await withClub(clubId, async (tx) => {
        const logo = await readSetting(tx, clubId, "club.logo");
        const bytes = logo && (await readUpload(tx, clubId, logo.file));
        return logo && bytes ? { type: logo.type, bytes } : null;
      })
    : null;
  if (!found) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(found.bytes), {
    headers: { "Content-Type": found.type, "X-Content-Type-Options": "nosniff", "Cache-Control": "no-cache" },
  });
}
