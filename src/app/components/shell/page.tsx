import { CalendarDays, CreditCard, House, IdCard, Settings, Users } from "lucide-react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { AppShell, type NavItem } from "@/ui";
import { MembersTable } from "../MembersTable";

// Sample data only.
const sample = { current: "/components/shell", callsign: "N0CALL" };

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("components");
  return { title: t("shellTitle"), robots: { index: false } };
}

// Previews AppShell and DataTable with sample data, for contributors and the end-to-end tests.
export default async function ShellPreviewPage() {
  const t = await getTranslations("components");
  const nav: NavItem[] = [
    { href: "/", label: t("navHome"), icon: House },
    { href: "/membership", label: t("navMembership"), icon: IdCard },
    { href: "/events", label: t("navEvents"), icon: CalendarDays },
    { href: "/components/shell", label: t("navMembers"), icon: Users, group: t("navOfficers") },
    { href: "/payments", label: t("navPayments"), icon: CreditCard, group: t("navOfficers") },
    { href: "/settings", label: t("navSettings"), icon: Settings, group: t("navOfficers") },
  ];
  return (
    <AppShell
      clubName={t("shellClub")}
      nav={nav}
      current={sample.current}
      callsign={sample.callsign}
      footer={
        <a className="ma-link" href="mailto:club@example.org">
          {t("shellContact")}
        </a>
      }
    >
      <div className="ma-pagehead">
        <div>
          <h1 className="ma-title-1">{t("tableLabel")}</h1>
          <p className="ma-muted">{t("shellIntro")}</p>
        </div>
      </div>
      <MembersTable />
    </AppShell>
  );
}
