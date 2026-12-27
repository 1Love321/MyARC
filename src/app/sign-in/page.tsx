import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Image from "next/image";
import lockup from "../../../docs/design/system/assets/logos/myarc-lockup.svg";
import lockupReversed from "../../../docs/design/system/assets/logos/myarc-lockup-reversed.svg";
import { installClub } from "@/lib/auth";
import logo from "../home.module.css";
import styles from "./sign-in.module.css";
import { SignInForm } from "./SignInForm";

// Reads the club's name on each request.
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("signIn");
  const found = await installClub();
  return { title: t("pageTitle", { clubName: found?.name || t("logoAlt") }) };
}

// Sign in with an emailed code (P0-07, docs/specs/sign-in-code.md). Clubs have no logo setting
// yet, so the page shows the MyARC lockup, as brand/1-logo.md allows before a club is branded.
export default async function SignInPage() {
  const t = await getTranslations("signIn");
  return (
    <div className={`${styles.shell}`}>
      <a className="ma-skip" href="#main">
        {t("skip")}
      </a>
      <header className={`${styles.column}`}>
        <Image src={lockup} alt={t("logoAlt")} className={`${logo.logo} ${logo.logoLight}`} priority />
        <Image src={lockupReversed} alt={t("logoAlt")} className={`${logo.logo} ${logo.logoDark}`} priority />
      </header>
      <main id="main" tabIndex={-1} className={`${styles.column}`}>
        <SignInForm />
      </main>
      <footer className={`ma-small ma-muted ${styles.column} ${styles.footer}`}>{t("poweredBy")}</footer>
    </div>
  );
}
