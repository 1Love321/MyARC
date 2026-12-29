"use client";
import { useTranslations } from "next-intl";
import { startTransition, useActionState, useState, type FormEvent } from "react";
import type { ProviderSettingsView } from "@/lib/payments/settings";
import { Copy } from "lucide-react";
import { Alert, Button, Select, TextField } from "@/ui";
import styles from "../admin.module.css";
import { SaveResult } from "../SaveResult";
import { saveKeys, testKeys, type SaveState, type TestState } from "./actions";
import own from "./payments.module.css";

const idle = { status: "idle" } as const;

/** One processor's own words from messages/en-US.json (paymentSettings.providers.<name>). */
export type ProviderText = {
  name: string;
  testIntro?: string;
  rejected?: string;
  /** Where in this processor's site the webhook address goes, if not its dashboard. */
  webhookHelp?: string;
  fields?: Readonly<Record<string, { label: string; help: string; error: string; choices?: Readonly<Record<string, string>> }>>;
};

/** A setting with a few allowed values, such as a test or live account: shown with its saved value. */
function ChoiceField({ id, name, label, description, options, saved, isInvalid, errorMessage }: { id: string; name: string; label: string; description: string; options: { id: string; label: string }[]; saved: string | undefined; isInvalid: boolean; errorMessage: string }) {
  const [value, setValue] = useState<string | null>(saved ?? null);
  return <Select id={id} name={name} label={label} description={description} options={options} value={value} onChange={setValue} isRequired={!saved} isInvalid={isInvalid} errorMessage={errorMessage} />;
}

/** One processor's webhook address, write-only keys and connection test (P1-06), on its own page. */
export function ProviderForm({ provider, text, addressIsLocal }: { provider: ProviderSettingsView; text: ProviderText; addressIsLocal: boolean }) {
  const t = useTranslations("paymentSettings");
  const [saved, save, saving] = useActionState<SaveState, FormData>(saveKeys, idle);
  const [tested, test, testing] = useActionState<TestState, FormData>(testKeys, idle);
  const { name } = provider;
  const label = text.name;
  const fieldText = (key: string) => text.fields?.[key] ?? { label: key, help: "", error: "" };
  const id = (key: string) => `${name}-${key}`;
  const invalid = (key: string) => saved.status === "invalid" && saved.fields.includes(key);
  // Submitting by hand keeps what was typed when the save fails; a successful save remounts the key fields, emptying them.
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    startTransition(() => save(form));
  };
  const remount = saved.status === "saved" ? saved.at : 0;
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  const copy = () =>
    navigator.clipboard.writeText(provider.webhookUrl).then(
      () => setCopied("copied"),
      () => setCopied("failed"),
    );

  return (
    <div className={styles.sections}>
      <section className={styles.section} aria-labelledby={`${name}-webhook`}>
        <h2 id={`${name}-webhook`} className="ma-title-2">
          {t("webhookTitle")}
        </h2>
        <p>{text.webhookHelp ?? t("webhookHelp", { provider: label })}</p>
        <p>
          <code className={own.code}>{provider.webhookUrl}</code>
        </p>
        <div className={own.copy}>
          <Button icon={Copy} onPress={copy}>
            {t("copy", { provider: label })}
          </Button>
          <p role="status" className="ma-muted">
            {copied === "copied" ? t("copied") : copied === "failed" ? t("copyFailed") : ""}
          </p>
        </div>
        {addressIsLocal && (
          <Alert tone="warning" title={t("webhookLocalTitle")}>
            {t("webhookLocal", { provider: label })}
          </Alert>
        )}
      </section>
      <section className={styles.section} aria-labelledby={`${name}-keys`}>
        <h2 id={`${name}-keys`} className="ma-title-2">
          {t("keysTitle")}
        </h2>
        <p className="ma-muted">{t("keysIntro")}</p>
        <form onSubmit={submit} className={styles.form} noValidate>
          <input type="hidden" name="provider" value={name} />
          {saved.status === "invalid" && (
            <SaveResult key={saved.at}>
              <Alert
                tone="danger"
                title={t("invalid")}
                action={
                  <ul className={styles.errorList}>
                    {saved.fields.map((key) => (
                      <li key={key}>
                        <a className="ma-link" href={`#${id(key)}`}>
                          {fieldText(key).label}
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
          {provider.fields.map(({ key, saved: isSaved, secret, choices, value }) => {
            const words = fieldText(key);
            if (choices) {
              return (
                <ChoiceField
                  key={`${key}-${remount}`}
                  id={id(key)}
                  name={`key.${key}`}
                  label={words.label}
                  description={words.help}
                  options={choices.map((choice) => ({ id: choice, label: words.choices?.[choice] ?? choice }))}
                  saved={value}
                  isInvalid={invalid(key)}
                  errorMessage={words.error}
                />
              );
            }
            return (
              <TextField
                key={`${key}-${remount}`}
                id={id(key)}
                name={`key.${key}`}
                type={secret ? "password" : "text"}
                label={words.label}
                description={[words.help, isSaved ? t("keySaved") : t("keyNotSaved")].filter(Boolean).join(" ")}
                autoComplete="off"
                isRequired={!isSaved}
                isInvalid={invalid(key)}
                errorMessage={words.error}
              />
            );
          })}
          <Button type="submit" variant="primary" isUnavailable={saving}>
            {saving ? t("saving") : t("save", { provider: label })}
          </Button>
          {(saved.status === "saved" || saved.status === "forbidden" || saved.status === "unknown" || saved.status === "error") && (
            <SaveResult key={saved.at}>
              {saved.status === "saved" ? (
                <Alert tone="success" title={t("saved", { provider: label })} />
              ) : (
                <Alert tone="danger" title={t("error")}>
                  {saved.status === "forbidden" ? t("forbidden") : saved.status === "unknown" ? t("unknown") : t("errorFix")}
                </Alert>
              )}
            </SaveResult>
          )}
        </form>
      </section>
      <section className={styles.section} aria-labelledby={`${name}-test`}>
        <h2 id={`${name}-test`} className="ma-title-2">
          {t("testTitle")}
        </h2>
        {text.testIntro && <p className="ma-muted">{text.testIntro}</p>}
        <form action={test} className={styles.form}>
          <input type="hidden" name="provider" value={name} />
          <Button type="submit" isUnavailable={testing}>
            {testing ? t("testing") : t("test", { provider: label })}
          </Button>
          {tested.status === "done" && (
            <SaveResult key={tested.at}>
              {tested.ok ? (
                <Alert tone="success" title={t("testOk", { provider: label })} />
              ) : (
                <Alert tone="danger" title={t("testFailed")}>
                  {testFix(tested.reason)}
                </Alert>
              )}
            </SaveResult>
          )}
        </form>
      </section>
    </div>
  );

  function testFix(reason: Extract<TestState, { ok: false }>["reason"]): string {
    if (reason === "rejected") return text.rejected ?? t("testRejected", { provider: label });
    if (reason === "notSaved") return t("testNotSaved");
    if (reason === "unreachable") return t("testUnreachable", { provider: label });
    if (reason === "failed") return t("testOtherError", { provider: label });
    if (reason === "unknown") return t("unknown");
    return t("forbidden");
  }
}
