"use client";
import { useTranslations } from "next-intl";
import { useActionState, useEffect, useRef, type ReactNode } from "react";
import { Alert, Button, Checkbox, TextField } from "@/ui";
import styles from "../admin.module.css";
import type { ConnectionTestResult } from "@/lib/backup-storage";
import type { BackupStorageField } from "@/lib/backup-storage/save";
import { saveStorage, testStorage, type SaveState, type TestState } from "./actions";

/** An answer from the server, focused when it arrives so screen readers read it. */
function Result({ at, children }: { at: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), [at]);
  return (
    <div ref={ref} tabIndex={-1}>
      {children}
    </div>
  );
}

type TextName = "endpoint" | "region" | "bucket" | "accessKeyId";
const TEXT_FIELDS: TextName[] = ["endpoint", "region", "bucket", "accessKeyId"];

export function StorageForm({ initial }: { initial: SaveState }) {
  const t = useTranslations("backups");
  const [state, save, saving] = useActionState(saveStorage, initial);
  const { values } = state;
  const invalid = state.status === "invalid" ? state.field : null;
  // Every key is written out so the message-key test can check it.
  const labels: Record<TextName, string> = { endpoint: t("endpoint"), region: t("region"), bucket: t("bucket"), accessKeyId: t("accessKeyId") };
  const help: Partial<Record<TextName, string>> = { endpoint: t("endpointHelp"), region: t("regionHelp") };
  const fixes: Record<BackupStorageField, string> = {
    endpoint: t("errors.endpoint"),
    region: t("errors.region"),
    bucket: t("errors.bucket"),
    accessKeyId: t("errors.accessKeyId"),
    secretKey: t("errors.secretKey"),
  };
  const field = (name: TextName) => (
    <TextField
      key={name}
      name={name}
      label={labels[name]}
      {...(help[name] ? { description: help[name] } : {})}
      defaultValue={values[name]}
      isInvalid={invalid === name}
      {...(invalid === name ? { errorMessage: fixes[name] } : {})}
      autoComplete="off"
    />
  );
  // The key resets the fields to the values the server answered with.
  return (
    <form action={save} className={styles.form} key={state.status === "idle" ? "idle" : state.at}>
      <Checkbox name="enabled" defaultSelected={values.enabled}>
        {t("enabled")}
      </Checkbox>
      <fieldset className={styles.fieldset}>
        <legend className="ma-label">{t("legend")}</legend>
        {TEXT_FIELDS.map(field)}
        <TextField
          name="secretKey"
          type="password"
          label={t("secretKey")}
          description={state.hasSecretKey ? t("secretKeySaved") : t("secretKeyNone")}
          isInvalid={invalid === "secretKey"}
          {...(invalid === "secretKey" ? { errorMessage: fixes.secretKey } : {})}
          autoComplete="new-password"
        />
      </fieldset>
      <Button type="submit" variant="primary" isUnavailable={saving}>
        {saving ? t("saving") : t("save")}
      </Button>
      {state.status === "saved" && (
        <Result at={state.at}>
          <Alert tone="success" title={t("saved")} />
        </Result>
      )}
      {(state.status === "invalid" || state.status === "forbidden" || state.status === "failed") && (
        <Result at={state.at}>
          <Alert tone="danger" title={t("error")}>
            {state.status === "invalid" ? t("fieldFix", { field: state.field === "secretKey" ? t("secretKey") : labels[state.field], fix: fixes[state.field] }) : state.status === "forbidden" ? t("forbidden") : t("failed")}
          </Alert>
        </Result>
      )}
    </form>
  );
}

export function TestConnection() {
  const t = useTranslations("backups");
  const reasons: Record<Exclude<ConnectionTestResult, { ok: true }>["reason"], string> = {
    notConfigured: t("reasons.notConfigured"),
    unreachable: t("reasons.unreachable"),
    refused: t("reasons.refused"),
    noBucket: t("reasons.noBucket"),
    failed: t("reasons.failed"),
  };
  const [state, test, testing] = useActionState<TestState>(testStorage, { status: "idle" });
  return (
    <form action={test} className={styles.form}>
      <Button type="submit" isUnavailable={testing}>
        {testing ? t("testing") : t("test")}
      </Button>
      {state.status === "tested" && (
        <Result at={state.at}>
          {state.ok ? (
            <Alert tone="success" title={t("connected")} />
          ) : (
            <Alert tone="danger" title={t("testFailed")}>
              {reasons[state.reason]}
              {state.reason !== "notConfigured" && state.detail && <> {t("serviceSaid", { detail: state.detail.slice(0, 300) })}</>}
            </Alert>
          )}
        </Result>
      )}
      {state.status === "forbidden" && (
        <Result at={state.at}>
          <Alert tone="danger" title={t("testFailed")}>
            {t("forbidden")}
          </Alert>
        </Result>
      )}
    </form>
  );
}
