import { getTranslations } from "next-intl/server";
import Image from "next/image";
import lockup from "../../docs/design/system/assets/logos/myarc-lockup.svg";
import lockupReversed from "../../docs/design/system/assets/logos/myarc-lockup-reversed.svg";
import styles from "./home.module.css";

// An empty home page: it only proves the design system's tokens, fonts and message file load.
export default async function HomePage() {
  const t = await getTranslations("home");
  return (
    <main className="ma-main">
      <div className="ma-pagehead">
        <h1 className="ma-title-1">
          <Image src={lockup} alt={t("logoAlt")} className={`${styles.logo} ${styles.logoLight}`} priority />
          <Image src={lockupReversed} alt={t("logoAlt")} className={`${styles.logo} ${styles.logoDark}`} priority />
        </h1>
      </div>
      <p>{t("intro")}</p>
    </main>
  );
}
