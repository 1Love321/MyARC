import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Image from "next/image";
import lockup from "../../../docs/design/system/assets/logos/myarc-lockup.svg";
import lockupReversed from "../../../docs/design/system/assets/logos/myarc-lockup-reversed.svg";
import logo from "../home.module.css";
import styles from "./sign-in.module.css";
import { SignInForm } from "./SignInForm";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("signIn");
  return { title: t("pageTitle") };
}

// Sign in with an emailed code (P0-07, docs/specs/sign-in-code.md).
export default async function SignInPage() {
  const t = await getTranslations("signIn");
  return (
    <main className={`ma-main ${styles.page}`}>
      <div>
        <Image src={lockup} alt={t("logoAlt")} className={`${logo.logo} ${logo.logoLight}`} priority />
        <Image src={lockupReversed} alt={t("logoAlt")} className={`${logo.logo} ${logo.logoDark}`} priority />
      </div>
      <SignInForm />
    </main>
  );
}
