"use client";
import { RotateCcw } from "lucide-react";
import { useTranslations } from "next-intl";
import type { JobSummary } from "@/lib/jobs";
import { Button, DataTable, StatusBadge, type DataTableColumn } from "@/ui";
import { retryFailedJob } from "./actions";
import styles from "./jobs.module.css";
import { jobStateTone } from "./states";

export interface JobRow {
  id: string;
  name: string;
  /** A plain name for a known job, or the name as stored. */
  label: string;
  state: JobSummary["state"];
  attempts: number;
  error: string | null;
  created: string;
  finished: string | null;
}

/** The club's jobs; a failed one has a "Retry job" button for people who may change club settings. */
export function JobsTable({
  rows,
  stateWords,
  canRetry,
  state,
  empty,
}: {
  rows: JobRow[];
  stateWords: Record<JobSummary["state"], string>;
  canRetry: boolean;
  /** The filter in the address, kept after a retry. */
  state?: JobSummary["state"] | undefined;
  empty: string;
}) {
  const t = useTranslations("jobs");
  // The retry button sits under the error, so it is on screen without scrolling the table sideways.
  const errorCell = (job: JobRow) => (
    <div className={styles.error}>
      {job.error && <span>{job.error}</span>}
      {canRetry && job.state === "failed" && (
        <form action={retryFailedJob}>
          <input type="hidden" name="name" value={job.name} />
          <input type="hidden" name="job" value={job.id} />
          {state && <input type="hidden" name="state" value={state} />}
          <Button type="submit" icon={RotateCcw} aria-label={t("retryNamed", { job: job.label, added: job.created })}>
            {t("retry")}
          </Button>
        </form>
      )}
    </div>
  );
  const columns: DataTableColumn<JobRow>[] = [
    { id: "job", name: t("columns.job"), cell: (job) => <span data-job={job.id}>{job.label}</span> },
    { id: "state", name: t("columns.state"), cell: (job) => <StatusBadge tone={jobStateTone(job.state)}>{stateWords[job.state]}</StatusBadge> },
    { id: "attempts", name: t("columns.attempts"), numeric: true, cell: (job) => job.attempts },
    { id: "error", name: t("columns.error"), cell: errorCell },
    { id: "created", name: t("columns.created"), cell: (job) => job.created },
    { id: "finished", name: t("columns.finished"), cell: (job) => job.finished ?? t("notFinished") },
  ];
  return (
    <div className={styles.results}>
      <DataTable label={t("tableLabel")} columns={columns} rows={rows} empty={empty} />
    </div>
  );
}
