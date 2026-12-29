"use client";
import { useTranslations } from "next-intl";
import { startTransition, useActionState, type FormEvent } from "react";
import { Alert, Button, TextField } from "@/ui";
import styles from "../admin.module.css";
import { SaveResult } from "../SaveResult";
import { saveInstructions, type SaveState } from "./actions";

const idle = { status: "idle" } as const;
const ARIA_VALIDATION = "aria";
export const INSTRUCTIONS_FIELD = "manual-instructions";

/**
 * The club's text on paying by Zelle, cash or check (docs/specs/application-checkout.md). The length is checked on the
 * server, not with maxlength, so pasted text that is too long is refused with a reason rather than cut short.
 */
export function InstructionsForm({ saved: current }: { saved: string }) {
  const t = useTranslations("paymentSettings");
  const [saved, save, saving] = useActionState<SaveState, FormData>(saveInstructions, idle);
  const invalid = saved.status === "invalid";
  // Submitting by hand keeps what was typed when the save is refused, as the processor keys form does.
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    startTransition(() => save(form));
  };
  return (
    <form onSubmit={submit} className={styles.form} noValidate>
      {invalid && (
        <SaveResult key={saved.at}>
          <Alert tone="danger" title={t("manualInvalid")}>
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
        // An invalid mark from the server must not block the next try, as native validation would.
        validationBehavior={ARIA_VALIDATION}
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
            <Alert tone="danger" title={t("manualError")}>
              {saved.status === "forbidden" ? t("forbidden") : t("errorFix")}
            </Alert>
          )}
        </SaveResult>
      )}
    </form>
  );
}
