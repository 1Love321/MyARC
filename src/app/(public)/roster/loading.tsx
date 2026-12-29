import { getTranslations } from "next-intl/server";

// Shown while the page reads the session and the roster.
export default async function Loading() {
  const t = await getTranslations("roster");
  return (
    <main className="ma-main" aria-busy="true">
      <p className="ma-muted">{t("loading")}</p>
    </main>
  );
}
