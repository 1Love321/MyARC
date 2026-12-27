import { getTranslations } from "next-intl/server";
import Image from "next/image";
import lockup from "../../../docs/design/system/assets/logos/myarc-lockup.svg";
import lockupReversed from "../../../docs/design/system/assets/logos/myarc-lockup-reversed.svg";
import styles from "./install.module.css";
import { Wizard } from "./Wizard";

// The first-run wizard (P0-03): a Wizard page, before anyone can sign in, so without the app shell.
export default async function InstallPage() {
  const t = await getTranslations();
  return (
    <div className={styles.page}>
      <a className="ma-skip" href="#main">
        {t("shell.skip")}
      </a>
      <header className={styles.header}>
        <Image src={lockup} alt={t("install.logoAlt")} className={`${styles.logo} ${styles.logoLight}`} priority />
        <Image src={lockupReversed} alt={t("install.logoAlt")} className={`${styles.logo} ${styles.logoDark}`} priority />
      </header>
      <main id="main" tabIndex={-1} className={`ma-main ${styles.main}`}>
        <Wizard />
      </main>
    </div>
  );
}
