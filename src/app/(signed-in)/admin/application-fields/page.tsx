import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { listApplicationFields, listMembershipTypes } from "@/lib/membership";
import { can } from "@/lib/permissions";
import { Alert, Button } from "@/ui";
import { SignedInShell } from "../../SignedInShell";
import { viewer } from "../../viewer";
import { SaveResult } from "../SaveResult";
import { moveField } from "./actions";
import { FieldForm } from "./FieldForm";
import styles from "./fields.module.css";
import { RetireButton } from "./RetireButton";

export const dynamic = "force-dynamic";

const path = "/admin/application-fields";
const TYPES_PATH = "/admin/membership/types";
const SAVED = ["added", "changed", "moved", "retired"] as const;
const KEEP = ["type"];
const UP = "up";
const DOWN = "down";
const NEW_FIELD = { label: "", helpText: "", kind: "text", choices: [], required: false } as const;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("applicationFields");
  return { title: t("title") };
}

type Search = { type?: string; edit?: string; saved?: string; error?: string };

// The extra questions on applications, per membership type (P1-03, docs/specs/applications.md). Needs membership.manage.
export default async function ApplicationFieldsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const { clubId, person } = await viewer();
  const { type: typeParam, edit, saved, error } = await searchParams;
  const { canManage, types } = await withClub(clubId, async (tx) => ({
    canManage: await can(tx, person.id, "membership.manage"),
    types: await listMembershipTypes(tx),
  }));
  if (!canManage) notFound();
  const chosen = types.find((type) => type.id === typeParam) ?? types[0];
  const fields = chosen ? await withClub(clubId, (tx) => listApplicationFields(tx, chosen.id)) : [];
  const editing = fields.find((field) => field.id === edit);
  const t = await getTranslations("applicationFields");
  const href = (params: Record<string, string>) => `${path}?${new URLSearchParams(params)}`;
  const savedKey = SAVED.find((key) => key === saved);
  const savedText = { added: t("added"), changed: t("changed"), moved: t("moved"), retired: t("retired") };
  const kinds = { text: t("kinds.text"), choice: t("kinds.choice"), yes_no: t("kinds.yes_no"), date: t("kinds.date") };
  return (
    <SignedInShell current={path}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <div className={styles.page}>
        <p className="ma-muted">{t("intro")}</p>
        {savedKey && (
          <SaveResult keep={KEEP}>
            <Alert tone="success" title={savedText[savedKey]} />
          </SaveResult>
        )}
        {error && (
          <SaveResult keep={KEEP}>
            <Alert tone="danger" title={t("failedChange")}>
              {error === "forbidden" ? t("forbidden") : t("failedFix")}
            </Alert>
          </SaveResult>
        )}
        {!chosen ? (
          <p>
            {t("noTypes")}{" "}
            <Link href={TYPES_PATH} className={`ma-link ${styles.typeLink}`}>
              {t("noTypesLink")}
            </Link>
          </p>
        ) : (
          <>
            <nav aria-labelledby="types-label">
              <h2 id="types-label" className="ma-title-2">
                {t("chooseType")}
              </h2>
              <ul className={styles.types}>
                {types.map((type) => (
                  <li key={type.id}>
                    <a href={href({ type: type.id })} aria-current={type.id === chosen.id ? "page" : undefined} className={`ma-link ${styles.typeLink}`}>
                      {type.name}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
            <section className={styles.section} aria-labelledby="questions-title">
              <h2 id="questions-title" className="ma-title-2">
                {t("questionsFor", { type: chosen.name })}
              </h2>
              {fields.length === 0 ? (
                <p>{t("empty")}</p>
              ) : (
                <ol className={styles.fields}>
                  {fields.map((field, index) => (
                    <li key={field.id} className={styles.field}>
                      <div className={styles.fieldText}>
                        <span className={styles.fieldLabel}>{field.label}</span>
                        <span className="ma-muted">
                          {kinds[field.kind]} · {field.required ? t("required") : t("optional")}
                        </span>
                        {field.kind === "choice" && <span className="ma-muted">{t("choicesList", { choices: field.choices.join(", ") })}</span>}
                        {field.helpText && <span className="ma-help">{field.helpText}</span>}
                      </div>
                      <div className={styles.fieldActions}>
                        <a href={`${href({ type: chosen.id, edit: field.id })}#form-title`} className={`ma-link ${styles.actionLink}`} aria-label={t("editLabel", { label: field.label })}>
                          {t("edit")}
                        </a>
                        {index > 0 && (
                          <form action={moveField}>
                            <input type="hidden" name="type" value={chosen.id} />
                            <input type="hidden" name="fieldId" value={field.id} />
                            <input type="hidden" name="direction" value={UP} />
                            <Button type="submit" aria-label={t("moveUpLabel", { label: field.label })}>
                              {t("moveUp")}
                            </Button>
                          </form>
                        )}
                        {index < fields.length - 1 && (
                          <form action={moveField}>
                            <input type="hidden" name="type" value={chosen.id} />
                            <input type="hidden" name="fieldId" value={field.id} />
                            <input type="hidden" name="direction" value={DOWN} />
                            <Button type="submit" aria-label={t("moveDownLabel", { label: field.label })}>
                              {t("moveDown")}
                            </Button>
                          </form>
                        )}
                        <RetireButton typeId={chosen.id} fieldId={field.id} label={field.label} />
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </section>
            <section className={styles.section} aria-labelledby="form-title">
              <h2 id="form-title" className={`ma-title-2 ${styles.target}`} tabIndex={-1}>
                {editing ? t("editTitle", { label: editing.label }) : t("addTitle")}
              </h2>
              <FieldForm
                key={`${editing?.id ?? "new"}-${savedKey ?? ""}-${fields.map((field) => field.updatedAt.getTime()).join()}`}
                typeId={chosen.id}
                values={
                  editing
                    ? { id: editing.id, label: editing.label, helpText: editing.helpText, kind: editing.kind, choices: editing.choices, required: editing.required }
                    : { ...NEW_FIELD, choices: [] }
                }
                {...(editing && { cancelHref: href({ type: chosen.id }) })}
              />
            </section>
          </>
        )}
      </div>
    </SignedInShell>
  );
}
