"use server";
import { notFound, redirect } from "next/navigation";
import { withClub } from "@/db";
import { recordAudit } from "@/lib/audit";
import { EXPORT_JOB, latestExportJob } from "@/lib/export";
import { enqueue } from "@/lib/jobs";
import { can } from "@/lib/permissions";
import { EXPORT_RETRY } from "@/worker/jobs/export";
import { viewer } from "../../viewer";

const PENDING = new Set(["created", "retry", "active"]);

/**
 * Queues the club's data export; needs admin.export. One export at a time: a start while one
 * waits or runs queues nothing. The audit entry is written first, so a failed start leaves none.
 */
export async function startExport(): Promise<void> {
  const { clubId, person } = await viewer();
  let result: "started" | "busy" | "forbidden" | "failed";
  try {
    result = await withClub(clubId, async (tx) => {
      if (!(await can(tx, person.id, "admin.export"))) return "forbidden";
      const latest = await latestExportJob(clubId);
      if (latest && PENDING.has(latest.state)) return "busy";
      await recordAudit(tx, { actor: person.id, action: "export.start", targetType: "export" });
      await enqueue(clubId, EXPORT_JOB, {}, { retry: EXPORT_RETRY });
      return "started";
    });
  } catch (error) {
    console.error("Starting the data export failed:", error instanceof Error ? error.name : "unknown error");
    result = "failed";
  }
  if (result === "forbidden") notFound();
  redirect(`/admin/export?${result === "started" ? "started=1" : result === "busy" ? "error=busy" : "error=start"}`);
}
