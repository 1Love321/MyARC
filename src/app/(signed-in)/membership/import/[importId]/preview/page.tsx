import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { getMemberImport, planImport } from "@/lib/membership";
import { can } from "@/lib/permissions";
import { Alert } from "@/ui";
import { SignedInShell } from "../../../../SignedInShell";
import { viewer } from "../../../../viewer";
import styles from "../../import.module.css";
import { problemRows, termText } from "../../labels";
import { ProblemsTable } from "../../ProblemsTable";
import { SampleTable } from "../../SampleTable";
import { Steps } from "../../Steps";
import { StartForm } from "./StartForm";
import { Counts } from "../../Counts";

export const dynamic = "force-dynamic";

const importPath = "/membership/import";
const SAMPLE_ROWS = 20;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("memberImport");
  return { title: `${t("steps.preview")} – ${t("title")}` };
}

// Step 3 of the member import wizard: what the import would add, and every problem by line. Needs membership.manage.
export default async function PreviewPage({ params }: { params: Promise<{ importId: string }> }) {
  const { clubId, person } = await viewer();
  const { importId } = await params;
  const data = await withClub(clubId, async (tx) => {
    if (!(await can(tx, person.id, "membership.manage"))) return null;
    const found = await getMemberImport(tx, importId);
    // A draft with no column choices yet has no preview: its plan would refuse the empty matching.
    const ready = found?.status === "draft" && Object.keys(found.mapping).length > 0;
    return found && { found, plan: ready ? await planImport(tx, importId) : null };
  });
  if (!data) notFound();
  const { found, plan } = data;
  if (!plan) redirect(found.status === "draft" ? `${importPath}/${importId}` : `${importPath}/${importId}/result`);
  const t = await getTranslations("memberImport");
  const problems = await problemRows(plan.problems, found);
  const withProblems = new Set(plan.problems.map((problem) => problem.row));
  const sample = await Promise.all(
    plan.rows.slice(0, SAMPLE_ROWS).map(async ({ row, personId, term }) => ({
      id: String(row.line),
      line: row.line,
      name: row.name,
      callSign: row.callSign,
      matched: personId !== null,
      problems: withProblems.has(row.line),
      term: term && row.term ? await termText({ type: row.term.membershipType, ...term }) : row.term ? t("termAlready") : t("noTerm"),
      household: row.household ? t("householdText", { key: row.household.key, role: row.household.rule ?? t("primary") }) : t("noHousehold"),
    })),
  );
  const back = (
    <Link className="ma-btn" href={`${importPath}/${importId}`}>
      {t("backToChoices")}
    </Link>
  );
  return (
    <SignedInShell current={importPath}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <div className={styles.page}>
        <Steps step={3} />
        <p>{t("previewIntro", { file: found.fileName })}</p>
        {plan.rows.length === 0 ? (
          <>
            <Alert tone="danger" title={t("noRowsTitle")}>
              {t("noRows")}
            </Alert>
            <div className={styles.actions}>
              <Link className="ma-btn" href={importPath}>
                {t("uploadFixed")}
              </Link>
            </div>
          </>
        ) : (
          <>
            <section className={styles.section} aria-labelledby="counts-heading">
              <h3 id="counts-heading" className="ma-title-3">
                {t("countsLabel")}
              </h3>
              {problems.length > 0 && <p className="ma-muted">{t("countsNote")}</p>}
              <Counts counts={plan.counts} />
            </section>
            {problems.length > 0 && (
              <section className={styles.section} aria-labelledby="problems-heading">
                <h3 id="problems-heading" className="ma-title-3">
                  {t("problemsHeading")}
                </h3>
                <Alert tone="danger" title={t("problemsTitle", { count: problems.length })}>
                  {t("problemsIntro")}
                </Alert>
                <ProblemsTable rows={problems} />
              </section>
            )}
            <section className={styles.section} aria-labelledby="sample-heading">
              <h3 id="sample-heading" className="ma-title-3">
                {t("sampleTitle")}
              </h3>
              {plan.rows.length > SAMPLE_ROWS && <p className="ma-muted">{t("sampleMore", { shown: SAMPLE_ROWS, total: plan.rows.length })}</p>}
              <SampleTable rows={sample} />
            </section>
            {problems.length > 0 ? (
              <div className={styles.actions}>
                <Link className="ma-btn ma-btn-primary" href={importPath}>
                  {t("uploadFixed")}
                </Link>
                {back}
              </div>
            ) : (
              <StartForm importId={importId} back={back} />
            )}
          </>
        )}
      </div>
    </SignedInShell>
  );
}
