import { asc, eq, sql } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { person, withClub } from "@/db";
import { can } from "@/lib/permissions";
import { currentHolders, positionHistory } from "@/lib/positions";
import { Alert, Button, Select, TextField } from "@/ui";
import { SignedInShell } from "../../../../SignedInShell";
import { viewer } from "../../../../viewer";
import { SaveResult } from "../../../SaveResult";
import { confirmMove } from "../../actions";
import { showDate } from "../../dates";
import styles from "../../positions.module.css";

export const dynamic = "force-dynamic";

const listPath = "/admin/positions";
const checkStep = "check";
const currentStep = "step";
const fields = { person: "person", date: "date" } as const;

type Params = { positionId: string };
type Answers = { person?: string; date?: string; step?: string; error?: string };

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("positions");
  return { title: t("move") };
}

const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);

// Move position (P0-08): step 1 asks for the new holder and the date, step 2 checks the answers. Nothing changes until step 2.
export default async function MovePositionPage({ params, searchParams }: { params: Promise<Params>; searchParams: Promise<Answers> }) {
  const { clubId, person: me } = await viewer();
  const { positionId } = await params;
  const answers = await searchParams;
  const data = await withClub(clubId, async (tx) => {
    if (!(await can(tx, me.id, "admin.positions"))) return null;
    const found = (await currentHolders(tx)).find((row) => row.positionId === positionId);
    if (!found) return null;
    // The move ends the open term (today's, or one already planned to start later), so that is the holder it names.
    const open = (await positionHistory(tx, positionId)).find((term) => term.endDate === null);
    const people = await tx
      .select({ id: person.id, label: person.name })
      .from(person)
      .where(eq(person.clubId, clubId))
      .orderBy(asc(person.name));
    const { rows } = await tx.execute<{ today: string }>(sql`select current_date::text as today`);
    return { name: found.positionName, open, people: people.filter((row) => row.id !== open?.personId), today: rows[0]!.today };
  });
  if (!data) notFound();
  const t = await getTranslations("positions");
  const { name, open, people, today } = data;
  const chosen = people.find((row) => row.id === answers.person);
  const date = answers.date ?? today;
  const dateError = !isDate(date) ? t("errorDate") : open && date < open.startDate ? t("errorDateBefore", { date: showDate(open.startDate) }) : undefined;
  const personError = chosen ? undefined : t("errorPerson");
  const checking = answers.step === checkStep && !dateError && !personError;
  const showErrors = answers.step === checkStep && !checking;
  const problems = [personError && { id: fields.person, text: personError }, dateError && { id: fields.date, text: dateError }].filter(
    (problem) => !!problem,
  );
  const here = `${listPath}/${positionId}/move`;
  const back = `${here}?${new URLSearchParams({ person: answers.person ?? "", date })}`;
  const steps = [t("stepChoose"), t("stepCheck")];
  const current = checking ? 1 : 0;
  const change = (answer: string) => (
    <dd>
      <Link className={`ma-link ${styles.target}`} href={back} aria-label={t("changeLabel", { answer: answer.toLowerCase() })}>
        {t("change")}
      </Link>
    </dd>
  );

  return (
    <SignedInShell current={listPath}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("moveTitle", { position: name })}</h1>
      </div>
      <div className={styles.page}>
        <ol className={styles.steps} aria-label={t("steps")}>
          {steps.map((step, index) => (
            <li key={step} aria-current={index === current ? currentStep : undefined}>
              {step}
            </li>
          ))}
        </ol>
        <h2 className="ma-title-2">{t("step", { step: current + 1, name: steps[current]! })}</h2>
        {checking ? (
          <form action={confirmMove} className={styles.form}>
            <dl className={styles.answers}>
              <div>
                <dt>{t("position")}</dt>
                <dd>{name}</dd>
              </div>
              <div>
                <dt>{t("currentHolder")}</dt>
                <dd>{open?.personName ?? t("vacant")}</dd>
              </div>
              <div>
                <dt>{t("newHolder")}</dt>
                <dd>{chosen!.label}</dd>
                {change(t("newHolder"))}
              </div>
              <div>
                <dt>{t("date")}</dt>
                <dd>{showDate(date)}</dd>
                {change(t("date"))}
              </div>
            </dl>
            <input type="hidden" name="position" value={positionId} />
            <input type="hidden" name="person" value={chosen!.id} />
            <input type="hidden" name="date" value={date} />
            <div className={styles.actions}>
              <Link className="ma-btn" href={back}>
                {t("back")}
              </Link>
              <Button type="submit" variant="primary">
                {t("move")}
              </Button>
            </div>
          </form>
        ) : (
          <form action={here} className={styles.form}>
            {showErrors && (
              <SaveResult keepAddress>
                <Alert tone="danger" title={t("errorTitle", { count: problems.length })}>
                  {problems.map((problem) => (
                    <a key={problem.id} className={`ma-link ${styles.problem}`} href={`#${problem.id}`}>
                      {problem.text}
                    </a>
                  ))}
                </Alert>
              </SaveResult>
            )}
            {answers.error && (
              <SaveResult keepAddress>
                <Alert tone="danger" title={t("failed")}>
                  {t("failedFix")}
                </Alert>
              </SaveResult>
            )}
            <input type="hidden" name="step" value={checkStep} />
            <Select
              id={fields.person}
              name={fields.person}
              label={t("newHolder")}
              description={t("newHolderHelp")}
              placeholder={t("choosePerson")}
              options={people}
              defaultValue={chosen?.id ?? null}
              isInvalid={showErrors && !!personError}
              {...(personError && { errorMessage: personError })}
            />
            <TextField
              id={fields.date}
              name={fields.date}
              type="date"
              label={t("date")}
              description={t("dateHelp")}
              defaultValue={date}
              isInvalid={showErrors && !!dateError}
              {...(dateError && { errorMessage: dateError })}
            />
            <div className={styles.actions}>
              <Link className="ma-btn" href={listPath}>
                {t("cancel")}
              </Link>
              <Button type="submit" variant="primary">
                {t("continue")}
              </Button>
            </div>
          </form>
        )}
      </div>
    </SignedInShell>
  );
}
