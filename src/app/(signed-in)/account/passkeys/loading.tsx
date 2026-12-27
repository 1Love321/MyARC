import { getTranslations } from "next-intl/server";

// Shown while the page reads the person and their passkeys.
export default async function Loading() {
  const t = await getTranslations("passkeys");
  return (
    <main className="ma-main" aria-busy="true">
      <p className="ma-muted">{t("loading")}</p>
    </main>
  );
}
