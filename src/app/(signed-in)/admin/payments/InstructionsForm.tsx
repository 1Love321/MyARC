"use client";
import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { Alert, Button, TextField } from "@/ui";
import styles from "../admin.module.css";
import { SaveResult } from "../SaveResult";
import { saveInstructions, type SaveState } from "./actions";

const idle = { status: "idle" } as const;
export const INSTRUCTIONS_FIELD = "manual-instructions";

/** The club's text on paying by Zelle, cash or check (docs/specs/application-checkout.md). */
export function InstructionsForm({ saved: current, maxLength }: { saved: string; maxLength: number }) {
  const t = useTranslations("paymentSettings");
  const [saved, save, saving] = useActionState<SaveState, FormData>(saveInstructions, idle);
  const invalid = saved.status === "invalid";
  return (
    <form action={save} className={styles.form}>
      {invalid && (
        <SaveResult key={saved.at}>
          <Alert tone="danger" title={t("invalid")}>
            <a className="ma-link" href={`#${INSTRUCTIONS_FIELD}`}>
              {t("manualTooLong")}
            </a>
          </Alert>
        </SaveResult>
      )}
      <TextField
        id={INSTRUCTIONS_FIELD}
        name="manualInstructions"
        label={t("manualLabel")}
        description={t("manualHelp")}
        multiline
        defaultValue={current}
        maxLength={maxLength}
        {...(invalid ? { isInvalid: true, errorMessage: t("manualTooLong") } : {})}
      />
      <div>
        <Button type="submit" variant="primary" isUnavailable={saving}>
          {saving ? t("saving") : t("manualSave")}
        </Button>
      </div>
      {saved.status !== "idle" && saved.status !== "invalid" && (
        <SaveResult key={saved.at}>
          {saved.status === "saved" ? (
            <Alert tone="success" title={t("manualSaved")} />
          ) : (
            <Alert tone="danger" title={t("error")}>
              {saved.status === "forbidden" ? t("forbidden") : t("errorFix")}
            </Alert>
          )}
        </SaveResult>
      )}
    </form>
  );
}
