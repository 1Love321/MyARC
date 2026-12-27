"use server";
import { redirect } from "next/navigation";
import { withClub } from "@/db";
import { can } from "@/lib/permissions";
import { movePosition } from "@/lib/positions";
import { viewer } from "../../viewer";

/** Moves the position from the check-your-answers step; refused, and nothing changed, without admin.positions. */
export async function confirmMove(form: FormData): Promise<void> {
  const { clubId, person } = await viewer();
  const positionId = String(form.get("position") ?? "");
  const newHolder = String(form.get("person") ?? "");
  const date = String(form.get("date") ?? "");
  let result: { termId: string } | "forbidden" | "failed";
  try {
    result = await withClub(clubId, async (tx) =>
      (await can(tx, person.id, "admin.positions")) ? { termId: await movePosition(tx, person.id, positionId, newHolder, date) } : "forbidden",
    );
  } catch {
    // A PositionError (the answers no longer fit) and any other failure both change nothing.
    result = "failed";
  }
  // The move page answers not found without admin.positions, so a lost permission is reported on the list.
  if (result === "forbidden") redirect("/admin/positions?error=forbidden");
  if (result === "failed") redirect(`/admin/positions/${encodeURIComponent(positionId)}/move?${new URLSearchParams({ person: newHolder, date, error: "failed" })}`);
  redirect(`/admin/positions?moved=${result.termId}`);
}
