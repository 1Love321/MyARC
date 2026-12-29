import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { formatCalendarDate } from "@/lib/format";
import { feeGuidance, readPaymentSettings } from "@/lib/payments/settings";
import { can } from "@/lib/permissions";
import { SignedInShell } from "../../SignedInShell";
import { viewer } from "../../viewer";
import styles from "../admin.module.css";
import own from "./payments.module.css";
import { ProviderForm, type ProviderText } from "./ProviderForm";

export const dynamic = "force-dynamic";

const path = "/admin/payments";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("paymentSettings");
  return { title: t("title") };
}

// The club's payment processor keys, their webhook addresses and fee notes (P1-06); only for people with finance.post.
export default async function PaymentSettingsPage() {
  const { clubId, person } = await viewer();
  const settings = await withClub(clubId, async (tx) => ((await can(tx, person.id, "finance.post")) ? readPaymentSettings(tx, clubId) : null));
  if (!settings) notFound();
  const t = await getTranslations("paymentSettings");
  const locale = await getLocale();
  // Each processor's own words, looked up by its name; one without any shows its name.
  // next-intl types raw() only for single messages, so the whole providers object is read untyped.
  const words = (t.raw as (key: string) => unknown)("providers") as Readonly<Record<string, ProviderText & { fee?: string; feeLink?: string }>>;
  const textOf = (name: string) => (Object.hasOwn(words, name) ? words[name]! : { name });
  return (
    <SignedInShell current={path}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <div className={styles.sections}>
        <p className={`ma-muted ${own.intro}`}>{t("intro")}</p>
        {settings.providers.map((provider) => (
          <ProviderForm key={provider.name} provider={provider} text={textOf(provider.name)} addressIsLocal={settings.addressIsLocal} />
        ))}
        <section className={styles.section} aria-labelledby="fees-title">
          <h2 id="fees-title" className="ma-title-2">
            {t("feesTitle")}
          </h2>
          <p className="ma-muted">{t("feesIntro")}</p>
          {feeGuidance.map((entry) => (
            <div key={entry.provider} className={own.fee}>
              <h3 className="ma-title-3">{t("feeHeading", { provider: textOf(entry.provider).name })}</h3>
              <p>{textOf(entry.provider).fee}</p>
              <p>
                <a className="ma-link" href={entry.source} rel="noopener noreferrer">
                  {textOf(entry.provider).feeLink}
                </a>
              </p>
              <p className="ma-muted">{t("feeDate", { date: formatCalendarDate(entry.date, { locale }) })}</p>
            </div>
          ))}
        </section>
      </div>
    </SignedInShell>
  );
}
