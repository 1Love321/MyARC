import { eq } from "drizzle-orm";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { club, withClub } from "@/db";
import { can } from "@/lib/permissions";
import { readSetting } from "@/lib/settings";
import { Alert } from "@/ui";
import { SignedInShell } from "../../SignedInShell";
import { viewer } from "../../viewer";
import styles from "../admin.module.css";
import { SaveResult } from "../SaveResult";
import { BrandingForm } from "./BrandingForm";

export const dynamic = "force-dynamic";

const path = "/admin/branding";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("branding");
  return { title: t("title") };
}

// Club branding (P0-06, docs/specs/branding.md). admin.access opens it; admin.settings changes it.
export default async function BrandingPage({ searchParams }: { searchParams: Promise<{ saved?: string }> }) {
  const { clubId, person } = await viewer();
  const data = await withClub(clubId, async (tx) => ({
    canOpen: await can(tx, person.id, "admin.access"),
    canChange: await can(tx, person.id, "admin.settings"),
    name: (await tx.select({ name: club.name }).from(club).where(eq(club.id, clubId)))[0]?.name ?? "",
    callSign: await readSetting(tx, clubId, "club.callSign"),
    colors: await readSetting(tx, clubId, "club.colors"),
    logo: await readSetting(tx, clubId, "club.logo"),
  }));
  if (!data.canOpen) notFound();
  const { saved } = await searchParams;
  const t = await getTranslations("branding");
  return (
    <SignedInShell current={path}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <section className={styles.section}>
        <p className="ma-muted">{t("intro")}</p>
        {saved && (
          <SaveResult>
            <Alert tone="success" title={t("saved")} />
          </SaveResult>
        )}
        {data.canChange ? (
          <BrandingForm
            values={{ clubName: data.name, callSign: data.callSign, ...data.colors, logoAlt: data.logo?.alt ?? "" }}
            logoFile={data.logo?.file ?? null}
          />
        ) : (
          <>
            <p>{t("readOnly")}</p>
            <dl className={styles.values}>
              <dt>{t("clubName")}</dt>
              <dd>{data.name}</dd>
              <dt>{t("callSign")}</dt>
              <dd className="ma-callsign">{data.callSign || t("none")}</dd>
              <dt>{t("primary")}</dt>
              <dd>
                {data.colors.primary && <span className={styles.swatch} style={{ background: data.colors.primary }} aria-hidden />}
                {data.colors.primary || t("default")}
              </dd>
              <dt>{t("secondary")}</dt>
              <dd>
                {data.colors.secondary && <span className={styles.swatch} style={{ background: data.colors.secondary }} aria-hidden />}
                {data.colors.secondary || t("default")}
              </dd>
              <dt>{t("logo")}</dt>
              <dd>
                {data.logo ? (
                  // eslint-disable-next-line @next/next/no-img-element -- served from the uploads volume, not optimized
                  <img src={`/club-logo?v=${encodeURIComponent(data.logo.file)}`} alt={data.logo.alt} className={styles.logo} />
                ) : (
                  t("none")
                )}
              </dd>
            </dl>
          </>
        )}
      </section>
    </SignedInShell>
  );
}
