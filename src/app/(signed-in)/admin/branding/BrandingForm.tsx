"use client";
import { CircleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { startTransition, useActionState, useState, type FormEvent } from "react";
import { FileTrigger } from "react-aria-components";
import { contrastRatio, suggestFix } from "@/lib/branding/contrast";
import { fixedTokens } from "@/lib/branding/theme";
import type { BrandingField, BrandingFieldError } from "@/lib/branding/save";
import { LOGO_TYPES } from "@/lib/settings/club-values";
import { Alert, Button, TextField } from "@/ui";
import styles from "../admin.module.css";
import { saveBrandingForm, type BrandingState } from "./actions";

type Values = { clubName: string; callSign: string; primary: string; secondary: string; logoAlt: string };

const LOGO: BrandingField = "logo";
const HEX = /^#[0-9a-fA-F]{6}$/;
const ground = fixedTokens.light.surface;

/** A color field with its contrast check for body text on the page background, and a one-button fix. */
function ColorField({ field, label }: { field: { name: string; value: string; onChange: (value: string) => void; isInvalid: boolean; errorMessage?: string }; label: string }) {
  const t = useTranslations("branding");
  const { value, onChange } = field;
  const valid = HEX.test(value.trim());
  const ratio = valid ? contrastRatio(value.trim(), ground) : null;
  const fix = ratio !== null && ratio < 4.5 ? suggestFix(value.trim(), ground, 4.5) : null;
  return (
    <div className={styles.color}>
      <div className={styles.colorRow}>
        <TextField {...field} label={label} description={t("colorHelp")} />
        {valid && <span className={styles.swatch} style={{ background: value.trim() }} aria-hidden />}
      </div>
      {fix && (
        <Alert
          tone="warning"
          title={t("contrastTitle", { ratio: Math.floor(ratio! * 100) / 100 })}
          action={
            <Button onPress={() => onChange(fix)}>{t("applyFix", { color: fix })}</Button>
          }
        >
          {t("contrastBody", { color: fix })}
        </Alert>
      )}
    </div>
  );
}

export function BrandingForm({ values, logoFile }: { values: Values; logoFile: string | null }) {
  const t = useTranslations("branding");
  const [state, formAction, pending] = useActionState<BrandingState, FormData>(saveBrandingForm, null);
  const [form, setForm] = useState(values);
  const [logo, setLogo] = useState<File | null>(null);
  const tError = useTranslations("branding.errors");
  const color = tError("color");
  // A message for each code saveBranding gives each field.
  const errorTexts: Record<BrandingField, Partial<Record<BrandingFieldError["code"], string>>> = {
    clubName: { required: tError("clubName"), tooBig: tError("tooLong") },
    callSign: { invalid: tError("callSign") },
    primary: { invalid: color },
    secondary: { invalid: color },
    logo: { type: tError("logoType"), tooBig: tError("logoTooBig"), empty: tError("logoEmpty") },
    logoAlt: { required: tError("logoAlt"), tooBig: tError("tooLong") },
  };
  // A field's error from the last save goes once the field is changed, so the form can be sent again.
  const [edited, setEdited] = useState<{ after: BrandingState; fields: Set<BrandingField> }>({ after: null, fields: new Set() });
  const markEdited = (field: BrandingField) =>
    setEdited((e) => ({ after: state, fields: new Set(e.after === state ? e.fields : []).add(field) }));
  const errorOf = (field: BrandingField) => {
    if (edited.after === state && edited.fields.has(field)) return undefined;
    const code = state?.errors.find((e) => e.field === field)?.code;
    return code && errorTexts[field][code];
  };
  // Each text field's name, value, change handler and error, by field.
  const fields = Object.fromEntries(
    (Object.keys(values) as (keyof Values)[]).map((key) => {
      const error = errorOf(key);
      const onChange = (value: string) => {
        setForm((f) => ({ ...f, [key]: value }));
        markEdited(key);
      };
      return [key, { name: key, value: form[key], onChange, isInvalid: !!error, ...(error && { errorMessage: error }) }];
    }),
  ) as Record<keyof Values, { name: string; value: string; onChange: (value: string) => void; isInvalid: boolean; errorMessage?: string }>;
  const logoError = errorOf("logo");
  // Not the form's action prop: React would reset the form after it, and the fields would lose what was typed.
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (logo) data.set("logo", logo);
    startTransition(() => formAction(data));
  };
  return (
    <form onSubmit={submit} className={styles.form} aria-busy={pending}>
      {state?.failed && <Alert tone="danger" title={t("error")}>{state.failed === "forbidden" ? t("forbidden") : t("errorFix")}</Alert>}
      {state && state.errors.length > 0 && <Alert tone="danger" title={t("fixFields")} />}
      <TextField {...fields.clubName} label={t("clubName")} isRequired />
      <TextField {...fields.callSign} label={t("callSign")} description={t("callSignHelp")} callsign />
      <ColorField field={fields.primary} label={t("primary")} />
      <ColorField field={fields.secondary} label={t("secondary")} />
      <div className={styles.field}>
        <span className="ma-label" id="logo-label">{t("logo")}</span>
        <span className="ma-help" id="logo-help">{t("logoHelp")}</span>
        {logoFile && !logo && (
          // eslint-disable-next-line @next/next/no-img-element -- the logo is served from the uploads volume, not optimized
          <img src={`/club-logo?v=${encodeURIComponent(logoFile)}`} alt={t("currentLogo")} className={styles.logo} />
        )}
        <FileTrigger acceptedFileTypes={[...LOGO_TYPES]} onSelect={(files) => {
            setLogo(files?.[0] ?? null);
            markEdited(LOGO);
          }}>
          <Button aria-describedby="logo-label logo-help">{logoFile ? t("replaceLogo") : t("chooseLogo")}</Button>
        </FileTrigger>
        {logo && <span>{t("chosen", { name: logo.name })}</span>}
        {logoError && (
          <span className="ma-error" role="alert">
            <CircleAlert className="ma-icon" aria-hidden />
            <span>{logoError}</span>
          </span>
        )}
      </div>
      {(logoFile || logo) && (
        <TextField {...fields.logoAlt} label={t("logoAlt")} description={t("logoAltHelp")} isRequired />
      )}
      <Button type="submit" variant="primary">
        {t("save")}
      </Button>
    </form>
  );
}
