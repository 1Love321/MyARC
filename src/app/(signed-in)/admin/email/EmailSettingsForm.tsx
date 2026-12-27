"use client";
import { useTranslations } from "next-intl";
import { startTransition, useActionState, useState, type FormEvent } from "react";
import type { EmailSettingsField, EmailSettingsView, Transport } from "@/lib/email/settings";
import { Alert, Button, Checkbox, Select, TextField } from "@/ui";
import styles from "../admin.module.css";
import { SaveResult } from "../SaveResult";
import { saveEmail, sendTest, type SaveState, type TestState } from "./actions";

const idle = { status: "idle" } as const;
const TRANSPORTS: readonly Transport[] = ["none", "smtp", "brevo"];
const toTransport = (value: string | null): Transport => TRANSPORTS.find((id) => id === value) ?? TRANSPORTS[0]!;
const FIELD = { fromAddress: "fromAddress", host: "host", port: "port", brevoApiKey: "brevoApiKey" } as const;

/** The transport choice, the fields for that transport only, and the test button (P0-13). */
export function EmailSettingsForm({ settings, email }: { settings: EmailSettingsView; email: string | null }) {
  const t = useTranslations("emailSettings");
  const [saved, save, saving] = useActionState<SaveState, FormData>(saveEmail, idle);
  const [tested, test, testing] = useActionState<TestState>(sendTest, idle);
  const [transport, setTransport] = useState<Transport>(settings.transport);
  const transportNames: Record<Transport, string> = { none: t("transports.none"), smtp: t("transports.smtp"), brevo: t("transports.brevo") };
  const invalid = (field: EmailSettingsField) => saved.status === "invalid" && saved.fields.includes(field);
  // Submitting by hand keeps what was typed when the save fails; a successful save remounts the secret fields, emptying them.
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    startTransition(() => save(form));
  };
  const secretKey = saved.status === "saved" ? saved.at : 0;
  const secretHelp = (isSaved: boolean) => (isSaved ? t("secretSaved") : t("secretNotSaved"));
  const fix = tested.status === "done" && !tested.ok ? fixFor(tested) : null;

  return (
    <div className={styles.sections}>
      <section className={styles.section} aria-label={t("title")}>
        <p className="ma-muted">{t("intro")}</p>
        <form onSubmit={submit} className={styles.form} noValidate>
          <Select
            name="transport"
            label={t("transport")}
            value={transport}
            onChange={(value) => setTransport(toTransport(value))}
            options={TRANSPORTS.map((id) => ({ id, label: transportNames[id] }))}
            {...(transport === "none" ? { description: t("notSetUp") } : {})}
          />
          {transport !== "none" && (
            <>
              <TextField name="fromName" label={t("fromName")} description={t("fromNameHelp")} defaultValue={settings.from.name} maxLength={200} />
              <TextField
                name="fromAddress"
                type="email"
                label={t("fromAddress")}
                description={t("fromAddressHelp")}
                defaultValue={settings.from.address}
                isRequired
                isInvalid={invalid(FIELD.fromAddress)}
                errorMessage={t("fromAddressError")}
              />
            </>
          )}
          {transport === "smtp" && (
            <>
              <TextField name="host" label={t("host")} defaultValue={settings.smtp.host} isRequired isInvalid={invalid(FIELD.host)} errorMessage={t("hostError")} />
              <TextField
                name="port"
                label={t("port")}
                description={t("portHelp")}
                inputMode="numeric"
                defaultValue={String(settings.smtp.port)}
                isRequired
                isInvalid={invalid(FIELD.port)}
                errorMessage={t("portError")}
              />
              <Checkbox name="secure" defaultSelected={settings.smtp.secure}>
                {t("secure")}
              </Checkbox>
              <TextField name="username" label={t("username")} description={t("usernameHelp")} defaultValue={settings.smtp.username} autoComplete="off" />
              <TextField
                key={`password-${secretKey}`}
                name="smtpPassword"
                type="password"
                label={t("password")}
                description={secretHelp(settings.smtpPasswordSaved)}
                autoComplete="new-password"
              />
            </>
          )}
          {transport === "brevo" && (
            <TextField
              key={`brevo-${secretKey}`}
              name="brevoApiKey"
              type="password"
              label={t("brevoApiKey")}
              description={secretHelp(settings.brevoApiKeySaved)}
              autoComplete="off"
              isRequired={!settings.brevoApiKeySaved}
              isInvalid={invalid(FIELD.brevoApiKey)}
              errorMessage={t("brevoApiKeyError")}
            />
          )}
          <Button type="submit" variant="primary" isUnavailable={saving}>
            {saving ? t("saving") : t("save")}
          </Button>
          {saved.status !== "idle" && (
            <SaveResult key={saved.at}>
              {saved.status === "saved" ? (
                <Alert tone="success" title={t("saved")} />
              ) : (
                <Alert tone="danger" title={saved.status === "invalid" ? t("invalid") : t("error")}>
                  {saved.status === "invalid" ? t("invalidFix") : saved.status === "forbidden" ? t("forbidden") : t("errorFix")}
                </Alert>
              )}
            </SaveResult>
          )}
        </form>
      </section>
      <section className={styles.section} aria-labelledby="test-title">
        <h2 id="test-title" className="ma-title-2">
          {t("testTitle")}
        </h2>
        <p className="ma-muted">{email ? t("testIntro", { email }) : t("testNoEmail")}</p>
        <form action={test} className={styles.form}>
          <Button type="submit" isUnavailable={testing}>
            {testing ? t("sending") : t("sendTest")}
          </Button>
          {tested.status === "done" && (
            <SaveResult key={tested.at}>
              {tested.ok ? (
                <Alert tone="success" title={t("testSent", { email: tested.to })}>
                  {t("testSentFix")}
                </Alert>
              ) : (
                <Alert tone="danger" title={t("testFailed")}>
                  {tested.reason === "sendFailed" && (
                    <>
                      {tested.detail}
                      <br />
                    </>
                  )}
                  {fix}
                </Alert>
              )}
            </SaveResult>
          )}
        </form>
      </section>
    </div>
  );

  function fixFor(result: Extract<TestState, { ok: false }>): string {
    if (result.reason === "forbidden") return t("forbidden");
    if (result.reason === "noEmail") return t("fixNoEmail");
    if (result.reason === "notConfigured") return t("fixNotConfigured");
    return "transport" in result && result.transport === "brevo" ? t("fixBrevo") : t("fixSmtp");
  }
}
