import { clubTheme } from "@/lib/branding/theme";
import { getSetting } from "@/lib/settings";

/** The club's colors as the club tokens (P0-06), after tokens.css. Only checked #rrggbb values reach the CSS. */
export async function ClubTheme({ clubId }: { clubId: string }) {
  const { primary, secondary } = await getSetting(clubId, "club.colors");
  const css = clubTheme({ primary, secondary });
  return css ? <style id="club-theme" dangerouslySetInnerHTML={{ __html: css }} /> : null;
}
