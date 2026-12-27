import { eq } from "drizzle-orm";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Image from "next/image";
import lockup from "../../../docs/design/system/assets/logos/myarc-lockup.svg";
import lockupReversed from "../../../docs/design/system/assets/logos/myarc-lockup-reversed.svg";
import poweredBy from "../../../docs/design/system/assets/logos/powered-by-myarc.svg";
import poweredByReversed from "../../../docs/design/system/assets/logos/powered-by-myarc-reversed.svg";
import { club, withClub } from "@/db";
import { installedClubId } from "@/lib/install";
import { ClubTheme } from "../ClubTheme";
import { getSetting } from "@/lib/settings";
import logo from "../home.module.css";
import styles from "./sign-in.module.css";
import { SignInForm } from "./SignInForm";

// Reads the club's name and logo on each request.
export const dynamic = "force-dynamic";

async function clubBranding() {
  const clubId = await installedClubId();
  if (!clubId) return null;
  const [row] = await withClub(clubId, (tx) => tx.select({ name: club.name }).from(club).where(eq(club.id, clubId)));
  return { clubId, name: row?.name ?? "", logo: await getSetting(clubId, "club.logo") };
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("signIn");
  const branding = await clubBranding();
  return { title: t("pageTitle", { clubName: branding?.name || t("logoAlt") }) };
}

// Sign in with an emailed code (P0-07, docs/specs/sign-in-code.md).
export default async function SignInPage() {
  const t = await getTranslations("signIn");
  const branding = await clubBranding();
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
        <SignInForm />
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
