import { getTranslations } from "next-intl/server";

// Shown while the page reads the session and the roster.
export default async function Loading() {
  const t = await getTranslations("roster");
  return (
    <main id="main" tabIndex={-1} className="ma-main" aria-busy="true">
      <h1 className="ma-title-1">{t("title")}</h1>
      <p className="ma-muted">{t("loading")}</p>
    </main>
  );
}
