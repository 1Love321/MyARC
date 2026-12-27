"use client";
import { CircleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { startTransition, useActionState, useEffect, useRef, useState, type FormEvent } from "react";
import { FileTrigger } from "react-aria-components";
import { contrastRatio } from "@/lib/branding/contrast";
import { deriveClubColors, fixedTokens } from "@/lib/branding/theme";
import type { BrandingField, BrandingFieldError } from "@/lib/branding/save";
import { LOGO_MAX_BYTES, LOGO_TYPES } from "@/lib/settings/club-values";
import { Alert, Button, TextField } from "@/ui";
import styles from "../admin.module.css";
import { saveBrandingForm, type BrandingState } from "./actions";

type Values = { clubName: string; callSign: string; primary: string; secondary: string; logoAlt: string };
type FieldProps = { id: string; name: string; value: string; onChange: (value: string) => void; isInvalid: boolean; errorMessage?: string };

const LOGO: BrandingField = "logo";
const PRIMARY = "primary";
const SECONDARY = "secondary";
const HEX = /^#[0-9a-fA-F]{6}$/;
const light = fixedTokens.light;
const WHITE = "#ffffff";
const floor2 = (n: number) => Math.floor(n * 100) / 100;

/**
 * Whether a color needs changing for body text, as clubTheme sees it in the light theme: the primary color
 * as text on every page background, the accent as the top bar behind white or ink text. Returns the
 * lowest ratio and the color the theme would use instead, or null when the color is used as chosen.
 */
function contrastCheck(kind: "primary" | "secondary", color: string): { ratio: number; fix: string } | null {
  if (!HEX.test(color)) return null;
  const c = color.toLowerCase();
  if (kind === "primary") {
    const derived = deriveClubColors({ primary: c });
    if (!derived.changed.light) return null;
    const ratio = Math.min(...[light.surface, light["surface-raised"], light["surface-sunken"]].map((g) => contrastRatio(c, g)));
    return { ratio: floor2(ratio), fix: derived.light.brand };
  }
  const derived = deriveClubColors({ secondary: c });
  if (!derived.changed.header) return null;
  return { ratio: floor2(Math.max(contrastRatio(c, WHITE), contrastRatio(c, light.ink))), fix: derived.light.header! };
}

/** A color field, checked when the person leaves it (not on every key), with a one-button fix. */
function ColorField({ field, kind, label }: { field: FieldProps; kind: "primary" | "secondary"; label: string }) {
  const t = useTranslations("branding");
  const { value, onChange } = field;
  const [checked, setChecked] = useState(value.trim());
  const [announce, setAnnounce] = useState("");
  const input = useRef<HTMLDivElement>(null);
  const check = contrastCheck(kind, checked);
  const apply = (fix: string) => {
    onChange(fix);
    setChecked(fix);
    setAnnounce(t("applied", { label, color: fix }));
    input.current?.querySelector("input")?.focus();
  };
  return (
    <div className={styles.color}>
      <div className={styles.colorRow} ref={input}>
        <TextField {...field} label={label} description={t("colorHelp")} onBlur={() => setChecked(value.trim())} />
        {HEX.test(value.trim()) && <span className={styles.swatch} style={{ background: value.trim() }} aria-hidden />}
      </div>
      {check && (
        <Alert
          tone="warning"
          title={kind === PRIMARY ? t("contrastPrimary", { ratio: check.ratio }) : t("contrastAccent", { ratio: check.ratio })}
          action={<Button onPress={() => apply(check.fix)}>{t("applyFix", { color: check.fix })}</Button>}
        >
          {t("contrastBody", { color: check.fix })}
        </Alert>
      )}
      <span role="status" className={styles.visuallyHidden}>
        {announce}
      </span>
    </div>
  );
}

export function BrandingForm({ values, logoFile }: { values: Values; logoFile: string | null }) {
  const t = useTranslations("branding");
  const [state, formAction, pending] = useActionState<BrandingState, FormData>(saveBrandingForm, null);
  const [form, setForm] = useState(values);
  const [logo, setLogo] = useState<File | null>(null);
  const [logoTooBig, setLogoTooBig] = useState(false);
  const summary = useRef<HTMLDivElement>(null);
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
  const labels: Record<BrandingField, string> = {
    clubName: t("clubName"),
    callSign: t("callSign"),
    primary: t("primary"),
    secondary: t("secondary"),
    logo: t("logo"),
    logoAlt: t("logoAlt"),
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
  // After a refused save, focus the summary so its list of errors is read first.
  useEffect(() => {
    if (state) summary.current?.focus();
  }, [state]);
  // Each text field's id, name, value, change handler and error, by field.
  const fields = Object.fromEntries(
    (Object.keys(values) as (keyof Values)[]).map((key) => {
      const error = errorOf(key);
      const onChange = (value: string) => {
        setForm((f) => ({ ...f, [key]: value }));
        markEdited(key);
      };
      return [key, { id: `branding-${key}`, name: key, value: form[key], onChange, isInvalid: !!error, ...(error && { errorMessage: error }) }];
    }),
  ) as Record<keyof Values, FieldProps>;
  const logoError = logoTooBig ? tError("logoTooBig") : errorOf(LOGO);
  // Not the form's action prop: React would reset the form after it, and the fields would lose what was typed.
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending || logoTooBig) return;
    const data = new FormData(event.currentTarget);
    if (logo) data.set("logo", logo);
    startTransition(() => formAction(data));
  };
  const errors = (state?.errors ?? []).filter(({ field }) => errorOf(field));
  return (
    <form onSubmit={submit} className={styles.form} aria-busy={pending} noValidate>
      {(state?.failed || errors.length > 0) && (
        <div ref={summary} tabIndex={-1}>
          {state?.failed ? (
            <Alert tone="danger" title={t("error")}>
              {state.failed === "forbidden" ? t("forbidden") : t("errorFix")}
            </Alert>
          ) : (
            <Alert tone="danger" title={t("fixFields")}>
              <ul className={styles.errorList}>
                {errors.map(({ field }) => (
                  <li key={field}>
                    <a href={field === LOGO ? "#branding-logo" : `#branding-${field}`}>
                      {labels[field]}: {errorOf(field)}
                    </a>
                  </li>
                ))}
              </ul>
            </Alert>
          )}
        </div>
      )}
      <TextField {...fields.clubName} label={t("clubName")} isRequired />
      <TextField {...fields.callSign} label={t("callSign")} description={t("callSignHelp")} callsign />
      <ColorField field={fields.primary} kind={PRIMARY} label={t("primary")} />
      <ColorField field={fields.secondary} kind={SECONDARY} label={t("secondary")} />
      <div className={styles.field}>
        <span className="ma-label" id="logo-label">
          {t("logo")}
        </span>
        <span className="ma-help" id="logo-help">
          {t("logoHelp")}
        </span>
        {logoFile && !logo && (
          // eslint-disable-next-line @next/next/no-img-element -- the logo is served from the uploads volume, not optimized
          <img src={`/club-logo?v=${encodeURIComponent(logoFile)}`} alt={t("currentLogo", { alt: values.logoAlt })} className={styles.logo} />
        )}
        <FileTrigger
          acceptedFileTypes={[...LOGO_TYPES]}
          onSelect={(files) => {
            const file = files?.[0] ?? null;
            setLogo(file);
            setLogoTooBig(!!file && file.size > LOGO_MAX_BYTES);
            markEdited(LOGO);
          }}
        >
          <Button id="branding-logo" aria-describedby="logo-label logo-help logo-chosen logo-error">
            {logoFile ? t("replaceLogo") : t("chooseLogo")}
          </Button>
        </FileTrigger>
        <span id="logo-chosen" role="status">
          {logo && t("chosen", { name: logo.name })}
        </span>
        {logoError && (
          <span id="logo-error" className="ma-error">
            <CircleAlert className="ma-icon" aria-hidden />
            <span>{logoError}</span>
          </span>
        )}
      </div>
      {(logoFile || logo) && <TextField {...fields.logoAlt} label={t("logoAlt")} description={t("logoAltHelp")} isRequired />}
      <Button type="submit" variant="primary" {...(pending && { isUnavailable: true })}>
        {pending ? t("saving") : t("save")}
      </Button>
    </form>
  );
}
