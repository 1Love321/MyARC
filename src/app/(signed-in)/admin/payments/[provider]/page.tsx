import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { readPaymentSettings } from "@/lib/payments/settings";
import { can } from "@/lib/permissions";
import { StatusBadge } from "@/ui";
import { SignedInShell } from "../../../SignedInShell";
import { viewer } from "../../../viewer";
import own from "../payments.module.css";
import { ProviderForm } from "../ProviderForm";
import { providerWords } from "../text";

export const dynamic = "force-dynamic";

const listPath = "/admin/payments";
type Params = { provider: string };

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const t = await getTranslations("paymentSettings");
  return { title: t("providerTitle", { provider: providerWords(t)((await params).provider).name }) };
}

// One processor's webhook address, write-only keys and connection test (P1-06); only for people with finance.post.
export default async function ProviderSettingsPage({ params }: { params: Promise<Params> }) {
  const { clubId, person } = await viewer();
  const { provider: name } = await params;
  const settings = await withClub(clubId, async (tx) => ((await can(tx, person.id, "finance.post")) ? readPaymentSettings(tx, clubId) : null));
  const provider = settings?.providers.find((entry) => entry.name === name);
  if (!settings || !provider) notFound();
  const t = await getTranslations("paymentSettings");
  const text = providerWords(t)(name);
  return (
    <SignedInShell current={listPath}>
      <p>
        <Link className={`ma-link ${own.target}`} href={listPath}>
          {t("backToList")}
        </Link>
      </p>
      <div className="ma-pagehead">
        <div className={own.head}>
          <h1 className="ma-title-1">{text.name}</h1>
          <StatusBadge tone={provider.connected ? "success" : "warning"}>{provider.connected ? t("connected") : t("notConnected")}</StatusBadge>
        </div>
      </div>
      <ProviderForm provider={provider} text={text} addressIsLocal={settings.addressIsLocal} />
    </SignedInShell>
  );
}
