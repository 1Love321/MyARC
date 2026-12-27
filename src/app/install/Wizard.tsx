"use client";
import { useFormatter, useMessages, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { InstallField, InstallFieldError } from "@/lib/install";
import { US_STATES } from "@/lib/settings/club-values";
import { Alert, Button, Select, TextField } from "@/ui";
import { checkInstall, installClub } from "./actions";
import styles from "./install.module.css";

type Field = "clubName" | "entityType" | "state" | "timeZone" | "fiscalYearStart" | "adminName" | "adminEmail";
type Answers = Record<Field, string>;

const STEPS = [
  { key: "club", fields: ["clubName", "entityType"] },
  { key: "location", fields: ["state", "timeZone"] },
  { key: "fiscalYear", fields: ["fiscalYearStart"] },
  { key: "admin", fields: ["adminName", "adminEmail"] },
  { key: "check", fields: [] },
] as const satisfies { key: string; fields: Field[] }[];
const LAST = STEPS.length - 1;
const TIME_ZONES = ["America/New_York", "America/Chicago", "America/Denver", "America/Phoenix", "America/Los_Angeles", "America/Anchorage", "America/Adak", "Pacific/Honolulu"] as const;
const ENTITY_TYPES = ["unincorporatedAssociation", "nonprofitCorporation"] as const;
const MONTHS = Array.from({ length: 12 }, (_, i) => String(i + 1));
const empty: Answers = { clubName: "", entityType: "", state: "", timeZone: "", fiscalYearStart: "1", adminName: "", adminEmail: "" };

const stepOf = (field: InstallField) => STEPS.findIndex((s) => (s.fields as readonly string[]).includes(field));
const focusField = (field: InstallField) => document.querySelector<HTMLElement>(`#field-${field} :is(input, button)`)?.focus();

/** The first-run wizard: docs/specs/install-wizard.md. */
export function Wizard() {
  const t = useTranslations("install");
  // Lists and per-field text are read by key from the message file, which a literal t() call can't do.
  const text = useMessages().install;
  const format = useFormatter();
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState(empty);
  const [errors, setErrors] = useState<InstallFieldError[]>([]);
  const [busy, setBusy] = useState(false);
  const [alreadyInstalled, setAlreadyInstalled] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const summary = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  // After a Change, Continue goes straight back to Check your answers.
  const [changing, setChanging] = useState(false);

  // A new step or new errors move focus, so screen readers say where the volunteer is.
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    (errors.length ? summary.current : heading.current)?.focus();
  }, [step, errors]);

  const monthName = (month: string) => format.dateTime(new Date(Date.UTC(2027, Number(month) - 1, 15)), { month: "long", timeZone: "UTC" });
  const options = {
    entityType: ENTITY_TYPES.map((id) => ({ id, label: text.entityTypes[id] })),
    state: US_STATES.map((id) => ({ id, label: text.states[id] })),
    timeZone: TIME_ZONES.map((id) => ({ id, label: text.timeZones[id] })),
    fiscalYearStart: MONTHS.map((id) => ({ id, label: monthName(id) })),
  };
  // A code with no message of its own falls back to the field's "required" message.
  const message = ({ field, code }: InstallFieldError) => {
    const messages: Partial<Record<InstallFieldError["code"], string>> = text.errors[field as Field] ?? {};
    return messages[code] ?? messages.required ?? "";
  };
  const help: Partial<Record<Field, string>> = { clubName: text.clubNameHelp, entityType: text.entityTypeHelp, state: text.stateHelp, adminEmail: text.adminEmailHelp };
  const errorFor = (field: Field) => errors.find((e) => e.field === field);
  const set = (field: Field) => (value: string | null) => setAnswers((a) => ({ ...a, [field]: value ?? "" }));
  const display = (field: Field) => {
    const value = answers[field];
    if (field === "fiscalYearStart") return monthName(value);
    return options[field as keyof typeof options]?.find((o) => o.id === value)?.label ?? value;
  };
  const go = (next: number, nextErrors: InstallFieldError[] = []) => {
    moved.current = true;
    setStep(next);
    setErrors(nextErrors);
  };
  const form = () => {
    const data = new FormData();
    for (const [name, value] of Object.entries(answers)) data.set(name, value);
    return data;
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    if (step === LAST) {
      const result = await installClub(null, form());
      if (result.ok) return router.replace("/");
      setBusy(false);
      if (result.reason === "already-installed") return setAlreadyInstalled(true);
      // The first step with an error; an error outside the steps stays on this one.
      const first = STEPS.findIndex((_, i) => result.errors.some((e) => stepOf(e.field) === i));
      return go(first >= 0 ? first : step, result.errors);
    }
    const fields: readonly string[] = STEPS[step]!.fields;
    const stepErrors = (await checkInstall(form())).filter((e) => fields.includes(e.field));
    setBusy(false);
    if (stepErrors.length) return go(step, stepErrors);
    if (changing) setChanging(false);
    go(changing ? LAST : step + 1);
  }

  const field = (name: Field) => {
    const error = errorFor(name);
    const common = {
      label: text[name],
      name,
      isInvalid: Boolean(error),
      ...(error ? { errorMessage: message(error) } : {}),
      ...(help[name] ? { description: help[name] } : {}),
    };
    return (
      <div id={`field-${name}`} key={name}>
        {name in options ? (
          <Select {...common} options={options[name as keyof typeof options]} value={answers[name] || null} onChange={set(name)} />
        ) : (
          <TextField
            {...common}
            value={answers[name]}
            onChange={set(name)}
            type={name === "adminEmail" ? "email" : "text"}
            autoComplete={name === "adminEmail" ? "email" : name === "adminName" ? "name" : "organization"}
          />
        )}
      </div>
    );
  };

  const current = STEPS[step]!;
  return (
    <form className={styles.wizard} onSubmit={submit} noValidate aria-busy={busy}>
      <ol className={styles.steps} aria-label={t("stepsLabel")}>
        {STEPS.map((s, i) => (
          <li key={s.key} aria-current={i === step ? "step" : undefined}>
            {text.steps[s.key]}
          </li>
        ))}
      </ol>
      <div>
        <p className="ma-small ma-muted">{t("progress", { step: step + 1, total: STEPS.length })}</p>
        <h1 ref={heading} tabIndex={-1} className={`ma-title-1 ${styles.heading}`}>
          {text.steps[current.key]}
        </h1>
        <p className="ma-muted">{text.intro[current.key]}</p>
      </div>
      {errors.length > 0 && (
        <div ref={summary} tabIndex={-1} className={styles.summary}>
          <Alert
            tone="danger"
            title={t("problem")}
            action={
              <ul className={styles.summaryList}>
                {errors.map((error) => (
                  <li key={error.field}>
                    <a
                      className="ma-link"
                      href={`#field-${error.field}`}
                      onClick={(event) => {
                        event.preventDefault();
                        if (stepOf(error.field) !== step) setStep(stepOf(error.field));
                        requestAnimationFrame(() => focusField(error.field));
                      }}
                    >
                      {message(error)}
                    </a>
                  </li>
                ))}
              </ul>
            }
          />
        </div>
      )}
      {alreadyInstalled && (
        <Alert tone="warning" title={t("alreadyInstalled")} action={<a className="ma-link" href="/sign-in">{t("signIn")}</a>} />
      )}
      {step === LAST ? (
        <dl className={`ma-facts ${styles.answers}`}>
          {STEPS.flatMap((s, i) =>
            s.fields.map((name) => (
              <div key={name} className={styles.answer}>
                <dt>{text[name]}</dt>
                <dd>{display(name)}</dd>
                <dd>
                  <Button
                    variant="quiet"
                    aria-label={t("changeLabel", { field: text[name] })}
                    onPress={() => {
                      setChanging(true);
                      go(i);
                    }}
                  >
                    {t("change")}
                  </Button>
                </dd>
              </div>
            )),
          )}
        </dl>
      ) : (
        current.fields.map(field)
      )}
      <div className={styles.actions}>
        <Button type="submit" variant="primary">
          {step === LAST ? (busy ? t("creating") : t("create")) : t("continue")}
        </Button>
        {step > 0 && <Button onPress={() => go(step - 1)}>{t("back")}</Button>}
      </div>
    </form>
  );
}
