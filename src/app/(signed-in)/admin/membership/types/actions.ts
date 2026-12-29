"use server";
import { redirect } from "next/navigation";
import { withClub } from "@/db";
import { createMembershipType, MembershipTypeError, retireMembershipType, updateMembershipType, type MembershipTypeInput } from "@/lib/membership";
import { can } from "@/lib/permissions";
import { viewer } from "../../../viewer";
import { readTypeForm, type Problem } from "./form-values";

export type SaveState =
  | { status: "idle" }
  | { status: "invalid"; at: number; problems: Problem[] }
  | { status: "forbidden" | "failed"; at: number };

export type RetireState = { status: "idle" } | { status: "forbidden" | "failed"; at: number };

const list = "/admin/membership/types";

/** Adds a type (no id in the form) or saves an existing one, then returns to the list naming it. Nothing is saved on any problem. */
export async function saveType(_state: SaveState, form: FormData): Promise<SaveState> {
  const { clubId, person } = await viewer();
  const at = Date.now();
  const id = String(form.get("id") ?? "");
  const { input, problems } = readTypeForm(form);
  if (problems.length > 0) return { status: "invalid", at, problems };
  let saved: string | "forbidden";
  try {
    saved = await withClub(clubId, async (tx) => {
      if (!(await can(tx, person.id, "membership.manage"))) return "forbidden";
      if (!id) return createMembershipType(tx, person.id, input as MembershipTypeInput);
      await updateMembershipType(tx, person.id, id, input as MembershipTypeInput);
      return id;
    });
  } catch (error) {
    if (error instanceof MembershipTypeError && error.field !== "id") return { status: "invalid", at, problems: [{ field: error.field, code: error.code }] };
    return { status: "failed", at };
  }
  if (saved === "forbidden") return { status: "forbidden", at };
  redirect(`${list}?${new URLSearchParams({ saved, change: id ? "updated" : "added" })}`);
}

/** Retires the type and returns to the list; a lost permission or a failure changes nothing and is shown in the dialog. */
export async function retireType(id: string): Promise<RetireState> {
  const { clubId, person } = await viewer();
  const at = Date.now();
  let result: "done" | "forbidden";
  try {
    result = await withClub(clubId, async (tx) => {
      if (!(await can(tx, person.id, "membership.manage"))) return "forbidden";
      await retireMembershipType(tx, person.id, id);
      return "done";
    });
  } catch {
    return { status: "failed", at };
  }
  if (result === "forbidden") return { status: "forbidden", at };
  redirect(`${list}?${new URLSearchParams({ saved: id, change: "retired" })}`);
}
