"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withClub, type ClubTransaction } from "@/db";
import {
  ApplicationFieldError,
  createApplicationField,
  moveApplicationField,
  retireApplicationField,
  updateApplicationField,
  type ApplicationFieldKind,
} from "@/lib/membership";
import { can } from "@/lib/permissions";
import { viewer } from "../../viewer";

const PATH = "/admin/application-fields";

/** A refused field and code from ApplicationFieldError, so the form shows the message next to the input. */
export type FieldFormState = { field?: string; code?: string; failed?: "forbidden" | "error" } | null;

const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
};

class Forbidden extends Error {}

const FORM_ERRORS: Record<string, string[]> = {
  label: ["required", "tooLong"],
  helpText: ["tooLong"],
  choices: ["tooFew", "tooMany", "length", "duplicate", "removed"],
};

/** Runs a change as the signed-in person, only with membership.manage. */
async function asManager<T>(change: (tx: ClubTransaction, personId: string) => Promise<T>): Promise<T> {
  const { clubId, person } = await viewer();
  return withClub(clubId, async (tx) => {
    if (!(await can(tx, person.id, "membership.manage"))) throw new Forbidden();
    return change(tx, person.id);
  });
}

const back = (typeId: string, params: Record<string, string>) => `${PATH}?${new URLSearchParams({ type: typeId, ...params })}`;

/** Adds a question, or saves the one named by fieldId; on success reloads the list with a status message. */
export async function saveField(_previous: FieldFormState, form: FormData): Promise<FieldFormState> {
  const typeId = text(form, "type");
  const fieldId = text(form, "fieldId");
  const input = {
    label: text(form, "label"),
    helpText: text(form, "helpText"),
    kind: text(form, "kind") as ApplicationFieldKind,
    choices: form.getAll("choice").filter((choice): choice is string => typeof choice === "string"),
    required: form.get("required") === "on",
  };
  try {
    await asManager((tx, personId) =>
      fieldId ? updateApplicationField(tx, personId, fieldId, input).then(() => fieldId) : createApplicationField(tx, personId, typeId, input),
    );
  } catch (error) {
    if (error instanceof Forbidden) return { failed: "forbidden" };
    // A type or field that went away (notFound, retired) can't be fixed in the form.
    // Only refusals the form can explain next to a field; anything else says nothing was changed.
    if (error instanceof ApplicationFieldError && FORM_ERRORS[error.field]?.includes(error.code)) return { field: error.field, code: error.code };
    return { failed: "error" };
  }
  // The list's address can repeat (?saved=added twice), so drop the cached page first.
  revalidatePath(PATH);
  redirect(back(typeId, { saved: fieldId ? "changed" : "added" }));
}

async function change(form: FormData, run: (tx: ClubTransaction, personId: string, id: string) => Promise<void>, saved: string) {
  const typeId = text(form, "type");
  let result = saved;
  try {
    await asManager((tx, personId) => run(tx, personId, text(form, "fieldId")));
  } catch (error) {
    result = error instanceof Forbidden ? "forbidden" : "failed";
  }
  revalidatePath(PATH);
  redirect(back(typeId, result === saved ? { saved } : { error: result }));
}

/** Moves a question up or down the form. */
export async function moveField(form: FormData): Promise<void> {
  const direction = text(form, "direction") === "up" ? "up" : "down";
  await change(form, (tx, personId, id) => moveApplicationField(tx, personId, id, direction), "moved");
}

/** Retires a question after the confirm dialog. */
export async function retireField(form: FormData): Promise<void> {
  await change(form, (tx, personId, id) => retireApplicationField(tx, personId, id), "retired");
}
