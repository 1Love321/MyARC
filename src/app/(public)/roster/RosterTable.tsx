"use client";
import Link from "next/link";
import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { DataTable, type DataTableColumn } from "@/ui";
import styles from "./roster.module.css";

export type RosterField = "name" | "callSign" | "licenseClass" | "membershipType" | "email" | "phone" | "address";
/** A roster row as the server shaped it: only the fields this viewer may see, so nothing else reaches the browser. */
export type RosterTableRow = { id: string; personId?: string } & Partial<Record<RosterField, string | null>>;

/** A call link for a phone as typed: its digits and +, without an extension ("x12", "ext. 12"), which a tel: link can't dial. */
export function telLink(phone: string): string {
  return `tel:${phone.split(/x|ext/i)[0]!.replace(/[^\d+]/g, "")}`;
}

/**
 * The roster: a table from 40em up and one card per member on a phone (MemberCard in the design
 * system). Only the fields the viewer may see; a name links to the member page for viewers given a person ID.
 */
export function RosterTable({ fields, rows }: { fields: RosterField[]; rows: RosterTableRow[] }) {
  const t = useTranslations("roster");
  // Literal keys, so the message test can check them.
  const labels: Record<RosterField, string> = {
    name: t("fields.name"),
    callSign: t("fields.callSign"),
    licenseClass: t("fields.licenseClass"),
    membershipType: t("fields.membershipType"),
    email: t("fields.email"),
    phone: t("fields.phone"),
    address: t("fields.address"),
  };
  // A hidden value and an empty one look the same, so neither tells the viewer which it is.
  const notShown = <span className={`ma-muted ${styles.nowrap}`}>{t("notShown")}</span>;
  const value = (row: RosterTableRow, field: RosterField): ReactNode => {
    const text = row[field];
    if (!text) return notShown;
    if (field === "name" && row.personId) return <Link className={`ma-link ${styles.target}`} href={`/membership/members/${row.personId}`}>{text}</Link>;
    if (field === "callSign") return <span className="ma-callsign">{text}</span>;
    if (field === "address") return <span className={styles.address}>{text}</span>;
    if (field === "email") return <a className={`ma-link ${styles.target} ${styles.wrap}`} href={`mailto:${text}`}>{text}</a>;
    if (field === "phone") return <a className={`ma-link ${styles.target}`} href={telLink(text)}>{text}</a>;
    return text;
  };
  if (rows.length === 0) return <p className="ma-muted">{t("empty")}</p>;
  const columns: DataTableColumn<RosterTableRow>[] = fields.map((field) => ({ id: field, name: labels[field], cell: (row) => value(row, field) }));
  // The card's heading is the first field, the name when the viewer may see it.
  const [head, ...facts] = fields;
  return (
    <>
      <div className={styles.table}>
        <DataTable label={t("title")} columns={columns} rows={rows} empty={t("empty")} />
      </div>
      <ul className={styles.cards} aria-label={t("title")}>
        {rows.map((row) => (
          <li key={row.id}>
            <article className="ma-card">
              <h2 className="ma-card-title">{value(row, head!)}</h2>
              {facts.length > 0 && (
                <dl className={`ma-facts ${styles.facts}`}>
                  {facts.map((field) => (
                    <div key={field} className={styles.fact}>
                      <dt>{labels[field]}</dt>
                      <dd>{value(row, field)}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </article>
          </li>
        ))}
      </ul>
    </>
  );
}
