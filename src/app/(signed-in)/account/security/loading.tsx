import { getTranslations } from "next-intl/server";

// Shown while the page reads the session and its sign-in security.
export default async function Loading() {
  const t = await getTranslations("security");
  return (
    <main className="ma-main" aria-busy="true">
      <p className="ma-muted">{t("loading")}</p>
    </main>
  );
}
