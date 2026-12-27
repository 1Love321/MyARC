"use client";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Form } from "react-aria-components";
import { authClient, isCancelled } from "@/lib/auth/client";
import { Alert, Button, TextField } from "@/ui";
import styles from "./security.module.css";

export interface SecurityState {
  /** The person's roles or positions need strong sign-in and this session isn't strong. */
  blocked: boolean;
  /** Their roles or positions need strong sign-in. */
  needed: boolean;
  strong: boolean;
  passkeys: number;
  app: boolean;
}

type Busy = "passkey" | "starting" | "checking" | null;
type Problem = "passkeyCancelled" | "passkeyFailed" | "wrongCode" | "tooMany" | "failed" | null;

const codeField = { autoComplete: "one-time-code", inputMode: "numeric" } as const;

// Sign-in security (P0-07, docs/specs/strong-sign-in.md): use or set up a passkey or authenticator app.
export function SecurityPanel({ state }: { state: SecurityState }) {
  const t = useTranslations("security");
  const router = useRouter();
  const [busy, setBusy] = useState<Busy>(null);
  const [problem, setProblem] = useState<Problem>(null);
  const [setup, setSetup] = useState<{ uri: string; key: string; backupCodes: string[] } | null>(null);
  const [shownCodes, setShownCodes] = useState<string[] | null>(null);
  const [code, setCode] = useState("");
  const [backup, setBackup] = useState(false);

  const problems: Record<Exclude<Problem, null>, { title: string; body: string }> = {
    passkeyCancelled: { title: t("passkeyCancelledTitle"), body: t("passkeyCancelledBody") },
    passkeyFailed: { title: t("passkeyFailedTitle"), body: t("passkeyFailedBody") },
    wrongCode: { title: t("wrongCodeTitle"), body: t("wrongCodeBody") },
    tooMany: { title: t("tooManyTitle"), body: t("tooManyBody") },
    failed: { title: t("failedTitle"), body: t("failedBody") },
  };
  const alert = problem && (
    <Alert tone={problem === "passkeyCancelled" ? "info" : "danger"} title={problems[problem].title}>
      {problems[problem].body}
    </Alert>
  );

  async function signInWithPasskey() {
    if (busy) return;
    setBusy("passkey");
    setProblem(null);
    const result = await authClient.signIn.passkey();
    setBusy(null);
    if (result?.error) {
      const errorCode = "code" in result.error ? result.error.code : undefined;
      return setProblem(isCancelled(errorCode) ? "passkeyCancelled" : "passkeyFailed");
    }
    router.push("/");
  }

  async function startApp() {
    if (busy) return;
    setBusy("starting");
    setProblem(null);
    const result = await authClient.twoFactor.enable({});
    setBusy(null);
    if (result.error || !result.data || !("totpURI" in result.data) || !result.data.totpURI) return setProblem("failed");
    const uri = result.data.totpURI;
    setSetup({ uri, key: new URL(uri).searchParams.get("secret") ?? "", backupCodes: result.data.backupCodes ?? [] });
  }

  async function checkCode() {
    if (busy) return;
    setBusy("checking");
    setProblem(null);
    const value = code.replace(/\s/g, "");
    const result = backup ? await authClient.twoFactor.verifyBackupCode({ code: value }) : await authClient.twoFactor.verifyTotp({ code: value });
    setBusy(null);
    if (result.error) return setProblem(result.error.status === 429 ? "tooMany" : result.error.status === 401 ? "wrongCode" : "failed");
    setCode("");
    if (setup) {
      // Shown once: only this page's memory holds them, and only until it is left.
      setShownCodes(setup.backupCodes);
      setSetup(null);
      return;
    }
    router.push("/");
  }

  const codeForm = (submitLabel: string) => (
    <Form
      className={`${styles.section}`}
      onSubmit={(event) => {
        event.preventDefault();
        void checkCode();
      }}
    >
      <TextField
        label={backup ? t("backupCodeLabel") : t("appCodeLabel")}
        description={backup ? t("backupCodeHelp") : t("appCodeHelp")}
        name="code"
        code
        isRequired
        value={code}
        onChange={setCode}
        {...(backup ? {} : codeField)}
      />
      {alert}
      <div className="ma-card-actions">
        <Button type="submit" variant="primary" isUnavailable={busy !== null}>
          {busy === "checking" ? t("checking") : submitLabel}
        </Button>
      </div>
      <p role="status" className={`ma-small ma-muted ${styles.flush}`}>
        {busy === "checking" ? t("checking") : ""}
      </p>
    </Form>
  );

  if (shownCodes) {
    return (
      <div className={styles.page}>
        <div className={`ma-pagehead ${styles.flush}`}>
          <h1 className={`ma-title-1 ${styles.flush}`}>{t("title")}</h1>
        </div>
        <Alert tone="success" title={t("appOnTitle")}>
          {t("appOnBody")}
        </Alert>
        <section aria-labelledby="backup-codes" className={`${styles.section}`}>
          <h2 id="backup-codes" className={`ma-title-2 ${styles.flush}`}>
            {t("backupCodesHeading")}
          </h2>
          <p className={styles.flush}>{t("backupCodesIntro")}</p>
          <ul className={styles.codes}>
            {shownCodes.map((value) => (
              <li key={value} className={styles.mono}>
                {value}
              </li>
            ))}
          </ul>
          <div className="ma-card-actions">
            <Button variant="primary" onPress={() => router.push("/")}>
              {t("continue")}
            </Button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <div className={`ma-pagehead ${styles.flush}`}>
        <h1 className={`ma-title-1 ${styles.flush}`}>{t("title")}</h1>
      </div>
      <p className={styles.flush}>{t("intro")}</p>
      {state.blocked && (
        <Alert tone="warning" title={t("neededTitle")}>
          {state.passkeys > 0 || state.app ? t("neededUseBody") : t("neededSetUpBody")}
        </Alert>
      )}

      <section aria-labelledby="passkeys" className={`${styles.section}`}>
        <h2 id="passkeys" className={`ma-title-2 ${styles.flush}`}>
          {t("passkeysHeading")}
        </h2>
        <p className={styles.flush}>{t("passkeyCount", { count: state.passkeys })}</p>
        {state.passkeys > 0 && !state.strong ? (
          <div className={`${styles.section}`}>
            <div className="ma-card-actions">
              <Button variant={state.blocked ? "primary" : "secondary"} isUnavailable={busy !== null} onPress={() => void signInWithPasskey()}>
                {busy === "passkey" ? t("usingPasskey") : t("usePasskey")}
              </Button>
            </div>
            {problem?.startsWith("passkey") && alert}
          </div>
        ) : (
          // A person who must use their app first can't add a passkey until they have.
          <p className={styles.flush}>
            {state.blocked && state.app ? (
              t("passkeyAfterApp")
            ) : (
              <Link className="ma-link" href="/account/passkeys">
                {state.passkeys > 0 ? t("managePasskeys") : t("addPasskey")}
              </Link>
            )}
          </p>
        )}
      </section>

      <section aria-labelledby="app" className={`${styles.section}`}>
        <h2 id="app" className={`ma-title-2 ${styles.flush}`}>
          {t("appHeading")}
        </h2>
        <p className={styles.flush}>{t("appIntro")}</p>
        {state.app && state.strong && <p className={styles.flush}>{t("appIsOn")}</p>}
        {state.app && !state.strong && (
          <>
            {codeForm(t("continue"))}
            <Button
              variant="quiet"
              onPress={() => {
                setBackup(!backup);
                setCode("");
                setProblem(null);
              }}
            >
              {backup ? t("useAppCode") : t("useBackupCode")}
            </Button>
          </>
        )}
        {!state.app && !setup && !(state.blocked && state.passkeys > 0) && (
          <>
            <div className="ma-card-actions">
              <Button isUnavailable={busy !== null} onPress={() => void startApp()}>
                {busy === "starting" ? t("starting") : t("setUpApp")}
              </Button>
            </div>
            {problem === "failed" && alert}
          </>
        )}
        {setup && (
          <div className={`${styles.section}`}>
            <ol className={styles.steps}>
              <li>
                {t("setupStepKey")} <span className={styles.mono}>{setup.key}</span>
              </li>
              <li>
                {t("setupStepLink")}{" "}
                <a className="ma-link" href={setup.uri}>
                  {t("setupLink")}
                </a>
              </li>
              <li>{t("setupStepCode")}</li>
            </ol>
            {codeForm(t("turnOn"))}
          </div>
        )}
      </section>
    </div>
  );
}
