import { withClub } from "@/db";
import { recordAudit } from "@/lib/audit";
import { latestExportJob, readExport } from "@/lib/export";
import { can } from "@/lib/permissions";
import { viewer } from "../../../viewer";

export const dynamic = "force-dynamic";

// The newest data export as a zip (docs/specs/data-export.md). Needs admin.export (404 without it); each download is
// audited. When the file isn't there, back to the export page with an explanation.
export async function GET(): Promise<Response> {
  const { clubId, person } = await viewer();
  const found = await withClub(clubId, async (tx) => {
    if (!(await can(tx, person.id, "admin.export"))) return null;
    const job = await latestExportJob(clubId);
    const bytes = job?.state === "completed" ? await readExport(tx, clubId, job.id) : null;
    if (!job || !bytes) return "gone" as const;
    await recordAudit(tx, { actor: person.id, action: "export.download", targetType: "export", targetId: job.id });
    return { bytes, date: (job.finishedAt ?? job.createdAt).toISOString().slice(0, 10) };
  });
  if (!found) return new Response(null, { status: 404 });
  if (found === "gone") return new Response(null, { status: 303, headers: { Location: "/admin/export?error=download" } });
  return new Response(new Uint8Array(found.bytes), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="myarc-export-${found.date}.zip"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    },
  });
}
