import { describe, expect, it } from "vitest";
import { checkInstall } from "@/app/install/actions";
import { validateInstall } from ".";

// Sample data only (CLAUDE.md).
const answers = {
  clubName: "Sample Amateur Radio Club",
  entityType: "unincorporatedAssociation",
  state: "AZ",
  timeZone: "America/Phoenix",
  fiscalYearStart: 1,
  adminName: "Sample Administrator",
  adminEmail: "n0call@example.org",
};

describe("validateInstall", () => {
  it("accepts the wizard's answers without logo or colors", () => {
    expect(validateInstall(answers)).toEqual([]);
  });

  it("reports each field with the installer's codes", () => {
    expect(validateInstall({ ...answers, clubName: " ", adminEmail: "n0call", adminName: "x".repeat(201), state: undefined })).toEqual(
      expect.arrayContaining([
        { field: "clubName", code: "required" },
        { field: "adminEmail", code: "invalid" },
        { field: "adminName", code: "tooBig" },
        { field: "state", code: "required" },
      ]),
    );
  });
});

describe("checkInstall", () => {
  it("validates the wizard's form fields without installing", async () => {
    const form = new FormData();
    for (const [name, value] of Object.entries(answers)) form.set(name, String(value));
    form.set("adminEmail", "");
    expect(await checkInstall(form)).toEqual([{ field: "adminEmail", code: "required" }]);
  });
});
