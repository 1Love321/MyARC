import { getTranslations } from "next-intl/server";

// Shown while the page reads the membership types and their questions.
export default async function Loading() {
  const t = await getTranslations("applicationFields");
  return (
    <main className="ma-main" aria-busy="true">
      <p className="ma-muted">{t("loading")}</p>
    </main>
  );
}
