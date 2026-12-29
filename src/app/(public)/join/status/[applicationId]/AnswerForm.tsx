"use client";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button, TextField } from "@/ui";
import { answerApplication } from "./actions";
import { ANSWER_FIELD, MAX_ANSWER_LENGTH } from "./ids";
import styles from "./status.module.css";

const ARIA_VALIDATION = "aria";

/** The applicant's answer to the club's question. */
export function AnswerForm({ applicationId, statusKey, error, questionId }: { applicationId: string; statusKey: string; error?: string | undefined; questionId?: string | undefined }) {
  const t = useTranslations("applicationStatus");
  const [busy, setBusy] = useState(false);
  return (
    <form action={answerApplication} className={styles.form} aria-busy={busy} onSubmit={() => setBusy(true)}>
      <input type="hidden" name="applicationId" value={applicationId} />
      <input type="hidden" name="key" value={statusKey} />
      <TextField
        id={ANSWER_FIELD}
        name="message"
        label={t("answer")}
        description={t("answerHelp")}
        multiline
        isRequired
        validationBehavior={ARIA_VALIDATION}
        maxLength={MAX_ANSWER_LENGTH}
        {...(questionId ? { "aria-describedby": questionId } : {})}
        {...(error ? { isInvalid: true, errorMessage: error } : {})}
      />
      <div>
        <Button type="submit" variant="primary" isUnavailable={busy}>
          {t("send")}
        </Button>
      </div>
    </form>
  );
}
