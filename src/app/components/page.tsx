import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Gallery } from "./Gallery";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("components");
  return { title: t("title"), robots: { index: false } };
}

// Shows each component in src/ui with sample data, for contributors and the end-to-end tests.
export default async function ComponentsPage() {
  const t = await getTranslations("components");
  return (
    <main className="ma-main">
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <p>{t("intro")}</p>
      <Gallery />
    </main>
  );
}
