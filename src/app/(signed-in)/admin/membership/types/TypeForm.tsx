"use client";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { startTransition, useActionState, useState, type FormEvent } from "react";
import { APPROVAL_MODES, PRORATION_RULES, RENEWAL_MODELS } from "@/db/schema/membership-values";
import { formatCalendarDate, formatMoney } from "@/lib/format";
import { termFor } from "@/lib/membership/rules";
import { Alert, Button, Checkbox, ConfirmDialog, Select, TextField } from "@/ui";
import { SaveResult } from "../../SaveResult";
import { retireType, saveType, type RetireState, type SaveState } from "./actions";
import { toTypeInput, type Problem, type TypeFormValues } from "./form-values";
import styles from "./types.module.css";

const idle = { status: "idle" } as const;
// The ids the error summary links to, by the field a problem names.
const ID = {
  name: "type-name",
  priceCents: "type-price",
  renewalModel: "type-renewal-model",
  termMonths: "type-term-months",
  proration: "type-proration",
  eligibilityNotes: "type-eligibility-notes",
  approvalMode: "type-approval-mode",
} as const;
const idOf = (field: string): string => (ID as Record<string, string>)[field] ?? ID.name;
// The fields a problem can name.
const F = { name: "name", priceCents: "priceCents", renewalModel: "renewalModel", termMonths: "termMonths", proration: "proration", eligibilityNotes: "eligibilityNotes", approvalMode: "approvalMode" } as const;
// The problem field a form value is checked as.
const PROBLEM_FIELD: Record<string, string[]> = { price: ["priceCents"], neverExpires: ["termMonths"], renewalModel: ["renewalModel", "termMonths", "proration"] };
const PREVIEW_FIELDS = ["priceCents", "termMonths", "renewalModel", "proration"];

/** The add and edit form for a membership type (P1-01), with the term for someone joining today and, when editing, Retire. */
export function TypeForm({ id, name, values, today, fiscalYearStart }: { id?: string; name?: string; values: TypeFormValues; today: string; fiscalYearStart: number }) {
  const t = useTranslations("membershipTypes");
  const [saved, save, saving] = useActionState<SaveState, FormData>(saveType, idle);
  const [rules, setRules] = useState(values);
  const [confirming, setConfirming] = useState(false);
  const [retired, setRetired] = useState<RetireState>(idle);
  const [retiring, setRetiring] = useState(false);
  // Fields changed since the last save: their error from that save no longer applies.
  const [edited, setEdited] = useState<string[]>([]);
  const change = (patch: Partial<TypeFormValues>) => {
    setRules((current) => ({ ...current, ...patch }));
    setEdited((current) => [...current, ...Object.keys(patch).flatMap((key) => PROBLEM_FIELD[key] ?? [key])]);
  };
  const problems: Problem[] = saved.status === "invalid" ? saved.problems : [];
  // Each problem's message, by field and code; a code without one gets the general message.
  const messages: Record<string, string> = {
    "name.required": t("errors.name.required"),
    "name.tooLong": t("errors.name.tooLong"),
    "name.taken": t("errors.name.taken"),
    "priceCents.notMoney": t("errors.priceCents.notMoney"),
    "priceCents.tooLarge": t("errors.priceCents.tooLarge"),
    "priceCents.negative": t("errors.priceCents.negative"),
    "termMonths.notWhole": t("errors.termMonths.notWhole"),
    "termMonths.outOfRange": t("errors.termMonths.outOfRange"),
    "termMonths.wholeYears": t("errors.termMonths.wholeYears"),
    "proration.anniversary": t("errors.proration.anniversary"),
    "eligibilityNotes.tooLong": t("errors.eligibilityNotes.tooLong"),
    "approvalMode.unknown": t("errors.approvalMode.unknown"),
  };
  const message = (problem: Problem) => messages[`${problem.field}.${problem.code}`] ?? t("errors.fallback");
  const renewalLabels: Record<(typeof RENEWAL_MODELS)[number], string> = {
    calendar_year: t("renewalModels.calendar_year"),
    fiscal_year: t("renewalModels.fiscal_year"),
    anniversary: t("renewalModels.anniversary"),
  };
  const prorationLabels: Record<(typeof PRORATION_RULES)[number], string> = { none: t("proration.none"), monthly: t("proration.monthly") };
  const approvalLabels: Record<(typeof APPROVAL_MODES)[number], string> = { manual: t("approvalModes.manual"), automatic: t("approvalModes.automatic") };
  const errorFor = (field: string) => {
    const problem = edited.includes(field) ? undefined : problems.find((p) => p.field === field);
    return problem ? { isInvalid: true, errorMessage: message(problem) } : {};
  };
  // Submitting by hand keeps what was typed when the save fails.
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setEdited([]);
    startTransition(() => save(form));
  };
  const retire = () => {
    setRetiring(true);
    startTransition(async () => {
      try {
        setRetired(await retireType(id!));
      } catch {
        setRetired({ status: "failed", at: Date.now() });
      } finally {
        setRetiring(false);
      }
    });
  };

  const preview = (() => {
    const { input, problems: found } = toTypeInput({ ...rules, name: "preview", eligibilityNotes: "" });
    const problem = found.find((p) => PREVIEW_FIELDS.includes(p.field));
    if (problem) return { text: message(problem), fix: t("previewFix") };
    const term = termFor(input, today, fiscalYearStart);
    const price = formatMoney(term.priceCents);
    const start = formatCalendarDate(term.start);
    return { text: term.end === null ? t("previewForever", { start, price }) : t("preview", { start, end: formatCalendarDate(term.end), price }) };
  })();

  return (
    <div className={styles.page}>
      {id && <p className="ma-muted">{t("formIntro")}</p>}
      <form onSubmit={submit} className={styles.form} noValidate>
        {saved.status === "invalid" && (
          <SaveResult key={saved.at} keepAddress>
            <Alert
              tone="danger"
              title={t("invalid")}
              action={
                <ul className={styles.errorList}>
                  {problems.map((problem) => (
                    <li key={`${problem.field}.${problem.code}`}>
                      <a className="ma-link" href={`#${idOf(problem.field)}`}>
                        {message(problem)}
                      </a>
                    </li>
                  ))}
                </ul>
              }
            >
              {t("invalidFix")}
            </Alert>
          </SaveResult>
        )}
        {(saved.status === "forbidden" || saved.status === "failed") && (
          <SaveResult key={saved.at} keepAddress>
            <Alert tone="danger" title={t("invalid")}>
              {saved.status === "forbidden" ? t("forbidden") : t("failed")}
            </Alert>
          </SaveResult>
        )}
        {id && <input type="hidden" name="id" value={id} />}
        <TextField id={ID.name} name="name" label={t("fields.name")} description={t("fields.nameHelp")} defaultValue={values.name} onChange={() => setEdited((current) => [...current, F.name])} isRequired maxLength={100} {...errorFor(F.name)} />
        <TextField
          id={ID.priceCents}
          name="price"
          label={t("fields.price")}
          description={t("fields.priceHelp")}
          inputMode="decimal"
          value={rules.price}
          onChange={(price) => change({ price })}
          isRequired
          {...errorFor(F.priceCents)}
        />
        <Select
          id={ID.renewalModel}
          name="renewalModel"
          label={t("fields.renewalModel")}
          description={t("fields.renewalModelHelp")}
          value={rules.renewalModel}
          onChange={(renewalModel) => change({ renewalModel: renewalModel ?? RENEWAL_MODELS[0] })}
          options={RENEWAL_MODELS.map((model) => ({ id: model, label: renewalLabels[model] }))}
          {...errorFor(F.renewalModel)}
        />
        <Checkbox name="neverExpires" isSelected={rules.neverExpires} onChange={(neverExpires) => change({ neverExpires })}>
          {t("fields.neverExpires")}
        </Checkbox>
        {!rules.neverExpires && (
          <TextField
            id={ID.termMonths}
            name="termMonths"
            label={t("fields.termMonths")}
            description={t("fields.termMonthsHelp")}
            inputMode="numeric"
            value={rules.termMonths}
            onChange={(termMonths) => change({ termMonths })}
            isRequired
            {...errorFor(F.termMonths)}
          />
        )}
        <Select
          id={ID.proration}
          name="proration"
          label={t("fields.proration")}
          description={t("fields.prorationHelp")}
          value={rules.proration}
          onChange={(proration) => change({ proration: proration ?? PRORATION_RULES[0] })}
          options={PRORATION_RULES.map((rule) => ({ id: rule, label: prorationLabels[rule] }))}
          {...errorFor(F.proration)}
        />
        <section className={`ma-card ${styles.preview}`} aria-labelledby="preview-title">
          <h2 id="preview-title" className="ma-title-3">
            {t("previewTitle")}
          </h2>
          <p>{preview.text}</p>
          {preview.fix && <p className="ma-muted">{preview.fix}</p>}
        </section>
        <Checkbox name="votes" defaultSelected={values.votes}>
          {t("fields.votes")}
        </Checkbox>
        <Checkbox name="householdAllowed" defaultSelected={values.householdAllowed}>
          {t("fields.householdAllowed")}
        </Checkbox>
        <Select
          id={ID.approvalMode}
          name="approvalMode"
          label={t("fields.approvalMode")}
          description={t("fields.approvalModeHelp")}
          value={rules.approvalMode}
          onChange={(approvalMode) => change({ approvalMode: approvalMode ?? APPROVAL_MODES[0] })}
          options={APPROVAL_MODES.map((mode) => ({ id: mode, label: approvalLabels[mode] }))}
          {...errorFor(F.approvalMode)}
        />
        <TextField
          id={ID.eligibilityNotes}
          name="eligibilityNotes"
          label={t("fields.eligibilityNotes")}
          description={t("fields.eligibilityNotesHelp")}
          defaultValue={values.eligibilityNotes}
          onChange={() => setEdited((current) => [...current, F.eligibilityNotes])}
          maxLength={2000}
          {...errorFor(F.eligibilityNotes)}
        />
        <div className={styles.actions}>
          <Link className="ma-btn" href="/admin/membership/types">
            {t("cancel")}
          </Link>
          <Button type="submit" variant="primary" isUnavailable={saving}>
            {saving ? t("saving") : t("save")}
          </Button>
        </div>
      </form>
      {id && (
        <section className={styles.form} aria-labelledby="retire-title">
          <h2 id="retire-title" className="ma-title-2">
            {t("retireSection")}
          </h2>
          <p>{t("retireIntro")}</p>
          <div>
            <Button onPress={() => setConfirming(true)}>
              {t("retire")}
            </Button>
          </div>
          <ConfirmDialog
            isOpen={confirming}
            onOpenChange={(open) => {
              setConfirming(open);
              if (!open) setRetired(idle);
            }}
            title={t("retireTitle", { name: name ?? "" })}
            confirmLabel={t("retire")}
            cancelLabel={t("cancel")}
            onConfirm={retire}
            busyText={retiring ? t("retiring") : undefined}
            error={retired.status === "forbidden" ? t("retireForbidden") : retired.status === "failed" ? t("retireFailed") : undefined}
          >
            {t("retireBody")}
          </ConfirmDialog>
        </section>
      )}
    </div>
  );
}
