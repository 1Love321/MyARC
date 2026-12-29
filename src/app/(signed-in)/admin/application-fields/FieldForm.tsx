"use client";
import { CircleAlert, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { startTransition, useActionState, useEffect, useRef, useState, type FormEvent } from "react";
import { Alert, Button, Checkbox, Select, TextField } from "@/ui";
import styles from "./fields.module.css";
import { saveField, type FieldFormState } from "./actions";

const KINDS = ["text", "choice", "yes_no", "date"] as const;
const LABEL = "label";
const HELP = "helpText";
const CHOICES = "choices";
type Kind = (typeof KINDS)[number];

export type FieldValues = { id?: string; label: string; helpText: string; kind: Kind; choices: string[]; required: boolean };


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
  // The message for each field and code ApplicationFieldError gives.
  const errors: Record<string, Record<string, string>> = {
    label: { required: t("errors.labelRequired"), tooLong: t("errors.labelTooLong") },
    helpText: { tooLong: t("errors.helpTooLong") },
    choices: {
      tooFew: t("errors.choicesTooFew"),
      tooMany: t("errors.choicesTooMany"),
      length: t("errors.choicesLength"),
      duplicate: t("errors.choicesDuplicate"),
      removed: t("errors.choicesRemoved"),
    },
  };
  const kinds: Record<Kind, string> = { text: t("kinds.text"), choice: t("kinds.choice"), yes_no: t("kinds.yes_no"), date: t("kinds.date") };
  const errorKey = state?.field && state.code ? errors[state.field]?.[state.code] : undefined;
  const errorOf = (field: string) => (state?.field === field ? errorKey : undefined);
  // isInvalid and the message for a TextField, from the last save.
  const invalid = (field: string) => {
    const message = errorOf(field);
    return message ? { isInvalid: true, errorMessage: message } : { isInvalid: false };
  };
  const choicesError = errorOf(CHOICES);
  // The choices the last refusal points at, so each gets its own edge and message.
  const wrongChoices = new Set(
    choicesError
      ? choices.flatMap((choice, index) => {
          const value = choice.trim();
          if (state?.code === "length") return !value || value.length > 200 ? [index] : [];
          if (state?.code === "duplicate") return choices.slice(0, index).some((c) => c.trim() === value) ? [index] : [];
          return [];
        })
      : [],
  );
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
              <a className={`ma-link ${styles.errorLink}`} href={`#${prefix}-${state.field === "choices" ? "choice-0" : state.field}`}>
                {errorOf(state.field!)}
              </a>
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
        {...invalid(LABEL)}
      />
      <TextField
        id={`${prefix}-helpText`}
        name="helpText"
        label={t("helpText")}
        description={t("helpTextHelp")}
        defaultValue={values.helpText}
        {...invalid(HELP)}
      />
      <Select
        label={t("kind")}
        options={KINDS.map((id) => ({ id, label: kinds[id] }))}
        value={kind}
        onChange={(value) => value && setKind(value as Kind)}
        isDisabled={editing}
        {...(editing && { description: t("kindFixed") })}
      />
      {kind === "choice" && (
        <fieldset className={styles.choices}>
          <legend className="ma-label">{t("choices")}</legend>
          <p className="ma-help">{t("choicesHelp")}</p>
          {choicesError && wrongChoices.size === 0 && (
            <p className="ma-error" id={`${prefix}-choices-error`}>
              <CircleAlert className="ma-icon" aria-hidden />
              <span>{choicesError}</span>
            </p>
          )}
          {choices.map((choice, index) => (
            <div key={index} className={styles.choiceRow}>
              <TextField
                id={`${prefix}-choice-${index}`}
                name="choice"
                label={t("choice", { number: index + 1 })}
                value={choice}
                onChange={(value) => setChoices((list) => list.map((c, i) => (i === index ? value : c)))}
                isReadOnly={editing && index < saved}
                {...(choicesError && wrongChoices.size === 0 && { "aria-describedby": `${prefix}-choices-error` })}
                {...(wrongChoices.has(index) && choicesError && { isInvalid: true, errorMessage: choicesError })}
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
                  {t("remove")}
                </Button>
              )}
            </div>
          ))}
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
        <Button type="submit" variant="primary" isUnavailable={pending}>
          {pending ? t("saving") : editing ? t("save") : t("add")}
        </Button>
        {cancelHref && (
          <a href={cancelHref} className="ma-btn">
            {t("cancelEdit")}
          </a>
        )}
      </div>
    </form>
  );
}
