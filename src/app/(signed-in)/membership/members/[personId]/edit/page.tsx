import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { LICENSE_CLASSES, withClub } from "@/db";
import { MAX_ADDRESS_LENGTH, MAX_PHONE_LENGTH } from "@/lib/membership";
import { can } from "@/lib/permissions";
import { Alert, Button, Checkbox, Select, TextField } from "@/ui";
import { SaveResult } from "../../../../admin/SaveResult";
import { SignedInShell } from "../../../../SignedInShell";
import { viewer } from "../../../../viewer";
import { saveMemberRecord } from "../../actions";
import { memberLabels } from "../../labels";
import { loadMember } from "../../load";
import styles from "../../members.module.css";

export const dynamic = "force-dynamic";

type Answers = { callSign?: string; licenseClass?: string; licenseExpiresOn?: string; arrlMember?: string; arrlExpiresOn?: string; phone?: string; address?: string; error?: string };
type Field = "callSign" | "licenseClass" | "licenseExpiresOn" | "arrlExpiresOn" | "phone" | "address";
const listPath = "/membership/members";
const noClass = "none";
const yes = "yes";

export async function generateMetadata({ params }: { params: Promise<{ personId: string }> }): Promise<Metadata> {
  const { clubId, person: me } = await viewer();
  const { personId } = await params;
  const data = await withClub(clubId, async (tx) => ((await can(tx, me.id, "membership.manage")) ? loadMember(tx, clubId, me.id, personId) : null));
  const t = await getTranslations("members");
  return { title: data ? t("editTitle", { name: data.name }) : t("edit") };
}

// Edit license and ARRL details (P1-14), and phone and address (P1-17), behind membership.manage. A refused save comes back with the answers in the address, except phone and address.
export default async function EditMemberPage({ params, searchParams }: { params: Promise<{ personId: string }>; searchParams: Promise<Answers> }) {
  const { clubId, person: me } = await viewer();
  const { personId } = await params;
  const answers = await searchParams;
  const data = await withClub(clubId, async (tx) => ((await can(tx, me.id, "membership.manage")) ? loadMember(tx, clubId, me.id, personId) : null));
  if (!data) notFound();
  const t = await getTranslations("members");
  const { name, record, contact } = data;
  const returned = answers.error !== undefined;
  const labels = await memberLabels();
  const text = answers.error && Object.hasOwn(labels.errors, answers.error) ? labels.errors[answers.error] : undefined;
  const fieldError = text ? { field: answers.error!.split(".")[0] as Field, text } : null;
  const stored = (key: Field) => (key === "phone" || key === "address" ? contact?.[key] : record[key]);
  // A refused save brings back what was typed, except phone and address, which stay out of the address: those start from what is stored.
  const value = (key: Field) => (returned && key !== "phone" && key !== "address" ? (answers[key] ?? "") : (stored(key) ?? ""));
  const arrlMember = returned ? answers.arrlMember === yes : record.arrlMember;
  // Each field's id, name, stored or typed value, and its error when the save refused it.
  // aria validation: a server error marks the field but must not block the next save, as native validity would.
  const field = (key: Field) => ({
    id: key,
    validationBehavior: "aria" as const,
    name: key,
    defaultValue: value(key) || (key === "licenseClass" ? noClass : ""),
    ...(fieldError?.field === key && { isInvalid: true, errorMessage: fieldError.text }),
  });
  const fields = {
    callSign: field("callSign"),
    licenseClass: field("licenseClass"),
    licenseExpiresOn: field("licenseExpiresOn"),
    arrlExpiresOn: field("arrlExpiresOn"),
    phone: field("phone"),
    address: field("address"),
  };
  const classes = [{ id: noClass, label: t("chooseClass") }, ...LICENSE_CLASSES.map((id) => ({ id, label: labels.classes[id] }))];
  const page = `/membership/members/${personId}`;

  return (
    <SignedInShell current={listPath}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("editTitle", { name })}</h1>
      </div>
      <form action={saveMemberRecord} className={styles.form}>
        {fieldError && (
          <SaveResult keepAddress>
            <Alert tone="danger" title={t("errorTitle", { count: 1 })}>
              <a className={`ma-link ${styles.problem}`} href={`#${fieldError.field}`}>
                {fieldError.text}
              </a>
              {contact && <p>{t("contactReset")}</p>}
            </Alert>
          </SaveResult>
        )}
        {returned && !fieldError && (
          <SaveResult keepAddress>
            <Alert tone="danger" title={t("failed")}>
              {t("failedFix")}
              {contact && <> {t("contactReset")}</>}
            </Alert>
          </SaveResult>
        )}
        <input type="hidden" name="personId" value={personId} />
        <TextField {...fields.callSign} label={t("callSign")} description={t("callSignHelp")} callsign />
        <Select
          {...fields.licenseClass}
          label={t("licenseClass")}
          placeholder={t("chooseClass")}
          options={classes}
        />
        <TextField
          {...fields.licenseExpiresOn}
          type="date"
          label={t("licenseExpiresOn")}
          description={t("licenseExpiresHelp")}
        />
        <Checkbox name="arrlMember" value={yes} defaultSelected={arrlMember}>
          {t("arrlMemberLabel")}
        </Checkbox>
        <TextField
          {...fields.arrlExpiresOn}
          type="date"
          label={t("arrlExpiresOn")}
          description={t("arrlExpiresHelp")}
        />
        {/* Contact details only for viewers who see every roster field, as on the member page. */}
        {contact && (
          <>
            <TextField {...fields.phone} type="tel" autoComplete="off" maxLength={MAX_PHONE_LENGTH} label={t("phone")} description={t("phoneHelp")} />
            <TextField {...fields.address} multiline autoComplete="off" maxLength={MAX_ADDRESS_LENGTH} label={t("address")} description={t("addressHelp")} />
          </>
        )}
        <div className={styles.actions}>
          <Link className="ma-btn" href={page}>
            {t("cancel")}
          </Link>
          <Button type="submit" variant="primary">
            {t("save")}
          </Button>
        </div>
      </form>
    </SignedInShell>
  );
}
