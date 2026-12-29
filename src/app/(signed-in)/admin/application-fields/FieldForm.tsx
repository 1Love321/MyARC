"use client";
import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { startTransition, useActionState, useEffect, useRef, useState, type FormEvent } from "react";
import { Alert, Button, Checkbox, Select, TextField } from "@/ui";
import styles from "./fields.module.css";
import { saveField, type FieldFormState } from "./actions";

const KINDS = ["text", "choice", "yes_no", "date"] as const;
type Kind = (typeof KINDS)[number];

export type FieldValues = { id?: string; label: string; helpText: string; kind: Kind; choices: string[]; required: boolean };

// The message for each field and code ApplicationFieldError gives.
const ERRORS: Record<string, Record<string, string>> = {
  label: { required: "labelRequired", tooLong: "labelTooLong" },
  helpText: { tooLong: "helpTooLong" },
  choices: { tooFew: "choicesTooFew", tooMany: "choicesTooMany", length: "choicesLength", duplicate: "choicesDuplicate", removed: "choicesRemoved" },
};

/** Adds a question, or edits one (values.id set): the kind is then fixed and saved choices can't be removed. */
export function FieldForm({ typeId, values, cancelHref }: { typeId: string; values: FieldValues; cancelHref?: string }) {
  const t = useTranslations("applicationFields");
  const [state, formAction, pending] = useActionState<FieldFormState, FormData>(saveField, null);
  const [kind, setKind] = useState<Kind>(values.kind);
  const [choices, setChoices] = useState(values.choices.length > 0 ? values.choices : ["", ""]);
  const summary = useRef<HTMLDivElement>(null);
  const editing = Boolean(values.id);
  const saved = values.choices.length;
  const prefix = editing ? "edit" : "add";
  const errorKey = state?.field && state.code ? ERRORS[state.field]?.[state.code] : undefined;
  const errorOf = (field: string) => (state?.field === field && errorKey ? t(`errors.${errorKey}`) : undefined);
  useEffect(() => {
    if (state) summary.current?.focus();
  }, [state]);
  // Not the form's action prop: React would reset the form after it, and the fields would lose what was typed.
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(event.currentTarget);
    startTransition(() => formAction(data));
  };
  const focusChoice = (index: number) => requestAnimationFrame(() => document.getElementById(`${prefix}-choice-${index}`)?.focus());
  return (
    <form onSubmit={submit} className={styles.form} aria-busy={pending} noValidate>
      {state && (state.failed || errorKey) && (
        <div ref={summary} tabIndex={-1}>
          {state.failed ? (
            <Alert tone="danger" title={t("failed")}>
              {state.failed === "forbidden" ? t("forbidden") : t("failedFix")}
            </Alert>
          ) : (
            <Alert tone="danger" title={t("fixFields")}>
              <a href={`#${prefix}-${state.field === "choices" ? "choice-0" : state.field}`}>{errorOf(state.field!)}</a>
            </Alert>
          )}
        </div>
      )}
      <input type="hidden" name="type" value={typeId} />
      {values.id && <input type="hidden" name="fieldId" value={values.id} />}
      <input type="hidden" name="kind" value={kind} />
      <TextField
        id={`${prefix}-label`}
        name="label"
        label={t("label")}
        description={t("labelHelp")}
        defaultValue={values.label}
        isRequired
        isInvalid={Boolean(errorOf("label"))}
        {...(errorOf("label") && { errorMessage: errorOf("label") })}
      />
      <TextField
        id={`${prefix}-helpText`}
        name="helpText"
        label={t("helpText")}
        description={t("helpTextHelp")}
        defaultValue={values.helpText}
        isInvalid={Boolean(errorOf("helpText"))}
        {...(errorOf("helpText") && { errorMessage: errorOf("helpText") })}
      />
      <Select
        label={t("kind")}
        options={KINDS.map((id) => ({ id, label: t(`kinds.${id}`) }))}
        value={kind}
        onChange={(value) => value && setKind(value as Kind)}
        isDisabled={editing}
        {...(editing && { description: t("kindFixed") })}
      />
      {kind === "choice" && (
        <fieldset className={styles.choices}>
          <legend className="ma-label">{t("choices")}</legend>
          <p className="ma-help">{t("choicesHelp")}</p>
          {choices.map((choice, index) => (
            <div key={index} className={styles.choiceRow}>
              <TextField
                id={`${prefix}-choice-${index}`}
                name="choice"
                label={t("choice", { number: index + 1 })}
                value={choice}
                onChange={(value) => setChoices((list) => list.map((c, i) => (i === index ? value : c)))}
                isReadOnly={editing && index < saved}
                isInvalid={Boolean(errorOf("choices"))}
              />
              {!(editing && index < saved) && choices.length > 2 && (
                <Button
                  aria-label={t("removeChoice", { number: index + 1 })}
                  onPress={() => {
                    setChoices((list) => list.filter((_, i) => i !== index));
                    focusChoice(Math.max(0, index - 1));
                  }}
                >
                  <X className="ma-icon" aria-hidden />
                </Button>
              )}
            </div>
          ))}
          {errorOf("choices") && <p className="ma-error">{errorOf("choices")}</p>}
          <Button
            onPress={() => {
              setChoices((list) => [...list, ""]);
              focusChoice(choices.length);
            }}
          >
            {t("addChoice")}
          </Button>
        </fieldset>
      )}
      <Checkbox name="required" defaultSelected={values.required}>
        {t("requiredCheck")}
      </Checkbox>
      <div className={styles.actions}>
        <Button type="submit" variant="primary" isDisabled={pending}>
          {pending ? t("saving") : editing ? t("save") : t("add")}
        </Button>
        {cancelHref && (
          <a href={cancelHref} className="ma-button">
            {t("cancelEdit")}
          </a>
        )}
      </div>
    </form>
  );
}
