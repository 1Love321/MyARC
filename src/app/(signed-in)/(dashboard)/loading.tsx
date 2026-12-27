import { getTranslations } from "next-intl/server";

// Shown while the dashboard reads the database (docs/design/system/brand/3-layout.md, Feedback). Only the
// dashboard has one: a streamed page sends its status first, so /admin couldn't answer not found.
export default async function Loading() {
  const t = await getTranslations("dashboard");
  return (
    <main className="ma-main" aria-busy="true">
      <p>{t("loading")}</p>
    </main>
  );
}
