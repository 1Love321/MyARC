import { eq } from "drizzle-orm";
import { getTranslations } from "next-intl/server";
import Image from "next/image";
import type { ReactNode } from "react";
import lockup from "../../docs/design/system/assets/logos/myarc-lockup.svg";
import lockupReversed from "../../docs/design/system/assets/logos/myarc-lockup-reversed.svg";
import poweredBy from "../../docs/design/system/assets/logos/powered-by-myarc.svg";
import poweredByReversed from "../../docs/design/system/assets/logos/powered-by-myarc-reversed.svg";
import { club, withClub } from "@/db";
import { installedClubId } from "@/lib/install";
import { getSetting } from "@/lib/settings";
import { ClubTheme } from "./ClubTheme";
import logo from "./home.module.css";
import styles from "./sign-in/sign-in.module.css";

/** The installed club's ID, name and logo, or null before the install. */
export async function clubBranding() {
  const clubId = await installedClubId();
  if (!clubId) return null;
  const [row] = await withClub(clubId, (tx) => tx.select({ name: club.name }).from(club).where(eq(club.id, clubId)));
  return { clubId, name: row?.name ?? "", logo: await getSetting(clubId, "club.logo") };
}

/** A signed-out page in one narrow column, with the club's logo or name above and the MyARC badge below. */
export async function PublicPage({ branding, children }: { branding: Awaited<ReturnType<typeof clubBranding>>; children: ReactNode }) {
  const t = await getTranslations("signIn");
  const clubLogo = branding?.logo;
  return (
    <div className={`${styles.shell}`}>
      {branding && <ClubTheme clubId={branding.clubId} />}
      <a className="ma-skip" href="#main">
        {t("skip")}
      </a>
      <header className={`${styles.column}`}>
        {clubLogo ? (
          // The club's logo is made for light backgrounds, so it sits on a light plate in both themes.
          <Image
            src={`/club-logo?v=${encodeURIComponent(clubLogo.file)}`}
            alt={branding.name || clubLogo.alt}
            width={320}
            height={96}
            unoptimized
            className={`${styles.clubLogo}`}
          />
        ) : (
          <>
            <Image src={lockup} alt={t("logoAlt")} className={`${logo.logo} ${logo.logoLight}`} priority />
            <Image src={lockupReversed} alt={t("logoAlt")} className={`${logo.logo} ${logo.logoDark}`} priority />
            {branding?.name && <p className={`ma-title-3 ${styles.clubName}`}>{branding.name}</p>}
          </>
        )}
      </header>
      <main id="main" tabIndex={-1} className={`${styles.column}`}>
        {children}
      </main>
      {/* The column's width is in ch, so the smaller text goes inside it and the edges line up. */}
      <footer className={`${styles.column}`}>
        <p className={`${styles.footerRule}`}>
          <Image src={poweredBy} alt={t("poweredBy")} className={`${styles.badge} ${logo.logoLight}`} />
          <Image src={poweredByReversed} alt={t("poweredBy")} className={`${styles.badge} ${logo.logoDark}`} />
        </p>
      </footer>
    </div>
  );
}
