"use server";
import { redirect } from "next/navigation";
import { withClub } from "@/db";
import { BrandingError, saveBranding, type BrandingFieldError } from "@/lib/branding/save";
import { viewer } from "../../viewer";

export type BrandingState = { errors: BrandingFieldError[]; failed?: "forbidden" | "error" } | null;

const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
};

/** Saves the branding form; on success reloads the page, so the new theme, name and logo show at once. */
export async function saveBrandingForm(_previous: BrandingState, form: FormData): Promise<BrandingState> {
  const { clubId, person } = await viewer();
  const file = form.get("logo");
  const logo = file instanceof File && file.size > 0 ? { bytes: Buffer.from(await file.arrayBuffer()), type: file.type } : undefined;
  let result;
  try {
    result = await withClub(clubId, (tx) =>
      saveBranding(tx, clubId, person.id, {
        clubName: text(form, "clubName"),
        callSign: text(form, "callSign"),
        primary: text(form, "primary"),
        secondary: text(form, "secondary"),
        logo,
        logoAlt: text(form, "logoAlt"),
      }),
    );
  } catch (error) {
    // A lost permission and any other failure get different messages; both change nothing.
    return { errors: [], failed: error instanceof BrandingError ? "forbidden" : "error" };
  }
  if (!result.ok) return { errors: result.errors };
  redirect("/admin/branding?saved=1");
}
