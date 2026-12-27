"use client";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Form } from "react-aria-components";
import { authClient, isCancelled } from "@/lib/auth/client";
import { Alert, Button, TextField } from "@/ui";
import styles from "./security.module.css";

export interface SecurityState {
  /** The person's roles or positions need strong sign-in and this session isn't strong. */
  blocked: boolean;
  strong: boolean;
  passkeys: number;
  app: boolean;
}

type Busy = "passkey" | "starting" | "checking" | null;
type Problem = "passkeyCancelled" | "passkeyFailed" | "failed" | null;
type CodeProblem = "empty" | "wrongCode" | "tooMany" | null;
type View = "main" | "setup" | "codes" | "done";

const codeField = { autoComplete: "one-time-code", inputMode: "numeric" } as const;
// Errors show under the field, in the design system's words, not as the browser's own bubble.
const formValidation = { validationBehavior: "aria" } as const;

/** The setup key in groups of four, so it can be read aloud and typed without losing one's place. */
const grouped = (key: string) => key.replace(/=+$/, "").match(/.{1,4}/g)?.join(" ") ?? key;

// Sign-in security (P0-07, docs/specs/strong-sign-in.md): use or set up a passkey or authenticator app.
export function SecurityPanel({ state }: { state: SecurityState }) {
  const t = useTranslations("security");
  const [view, setView] = useState<View>("main");
  const [busy, setBusy] = useState<Busy>(null);
  const [problem, setProblem] = useState<Problem>(null);
  const [codeProblem, setCodeProblem] = useState<CodeProblem>(null);
  const [setup, setSetup] = useState<{ uri: string; key: string; backupCodes: string[] } | null>(null);
  const [code, setCode] = useState("");
  const [backup, setBackup] = useState(false);
  const [copied, setCopied] = useState<"key" | "codes" | null>(null);
  // Each new view replaces the control that had focus; focus moves to its heading.
  const viewHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (view !== "main") viewHeading.current?.focus();
  }, [view]);

  const problems: Record<Exclude<Problem, null>, { title: string; body: string }> = {
    passkeyCancelled: { title: t("passkeyCancelledTitle"), body: t("passkeyCancelledBody") },
    passkeyFailed: { title: t("passkeyFailedTitle"), body: t("passkeyFailedBody") },
    failed: { title: t("failedTitle"), body: t("failedBody") },
  };
  const alert = problem && (
    <Alert tone={problem === "passkeyCancelled" ? "info" : "danger"} title={problems[problem].title}>
      {problems[problem].body}
    </Alert>
  );
  const busyText = { passkey: t("usingPasskey"), starting: t("starting"), checking: t("checking") };
  const status = (
    <p role="status" className={`ma-small ma-muted ${styles.flush}`}>
      {busy ? busyText[busy] : copied === "key" ? t("keyCopied") : copied === "codes" ? t("codesCopied") : ""}
    </p>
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
    setView("done");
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
    setView("setup");
  }

  async function checkCode() {
    if (busy) return;
    const value = code.replace(/\s/g, "");
    setProblem(null);
    if (!value) return setCodeProblem("empty");
    setCodeProblem(null);
    setBusy("checking");
    const result = backup ? await authClient.twoFactor.verifyBackupCode({ code: value }) : await authClient.twoFactor.verifyTotp({ code: value });
    setBusy(null);
    if (result.error) {
      if (result.error.status === 429) return setCodeProblem("tooMany");
      if (result.error.status === 401) return setCodeProblem("wrongCode");
      return setProblem("failed");
    }
    setCode("");
    // Shown once: only this page's memory holds the backup codes, and only until it is left.
    setView(setup ? "codes" : "done");
  }

  async function copyKey() {
    await navigator.clipboard.writeText(setup?.key.replace(/=+$/, "") ?? "");
    setCopied("key");
  }

  async function copyCodes() {
    await navigator.clipboard.writeText(setup?.backupCodes.join("\n") ?? "");
    setCopied("codes");
  }

  const codeMessages = { empty: backup ? t("backupCodeEmpty") : t("appCodeEmpty"), wrongCode: t("wrongCode"), tooMany: t("tooMany") };
  const codeForm = (submitLabel: string, primary: boolean) => (
    <Form
      className={`${styles.section}`}
      {...formValidation}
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
        value={code}
        onChange={setCode}
        isInvalid={codeProblem !== null}
        {...(codeProblem && { errorMessage: codeMessages[codeProblem] })}
        {...(backup ? {} : codeField)}
      />
      {problem === "failed" && alert}
      <div className="ma-card-actions">
        <Button type="submit" variant={primary ? "primary" : "secondary"} isUnavailable={busy !== null}>
          {busy === "checking" ? t("checking") : submitLabel}
        </Button>
      </div>
    </Form>
  );

  const head = (
    <div className={`ma-pagehead ${styles.flush}`}>
      <h1 className={`ma-title-1 ${styles.flush}`}>{t("title")}</h1>
    </div>
  );

  if (view === "done") {
    return (
      <div className={`${styles.page}`}>
        {head}
        <h2 ref={viewHeading} tabIndex={-1} className={`ma-title-2 ${styles.flush}`}>
          {t("doneTitle")}
        </h2>
        <p className={`${styles.flush}`}>{t("doneBody")}</p>
        <p className={`${styles.flush}`}>
          <Link className={`ma-btn ma-btn-primary ${styles.buttonLink}`} href="/">
            {t("goToDashboard")}
          </Link>
        </p>
      </div>
    );
  }

  if (view === "codes" && setup) {
    return (
      <div className={`${styles.page}`}>
        {head}
        <Alert tone="success" title={t("appOnTitle")}>
          {t("appOnBody")}
        </Alert>
        <section aria-labelledby="security-backup-codes" className={`${styles.section}`}>
          <h2 id="security-backup-codes" ref={viewHeading} tabIndex={-1} className={`ma-title-2 ${styles.flush}`}>
            {t("backupCodesHeading")}
          </h2>
          <p className={`${styles.flush}`}>{t("backupCodesIntro")}</p>
          <ul className={`${styles.codes}`}>
            {setup.backupCodes.map((value) => (
              <li key={value}>{value}</li>
            ))}
          </ul>
          <div className="ma-card-actions">
            <Button onPress={() => void copyCodes()}>{t("copyCodes")}</Button>
            <Button onPress={() => window.print()}>{t("printCodes")}</Button>
          </div>
          {status}
          <p className={`${styles.flush}`}>
            <Link className={`ma-btn ma-btn-primary ${styles.buttonLink}`} href="/">
              {t("savedCodes")}
            </Link>
          </p>
        </section>
      </div>
    );
  }

  const usable = state.passkeys > 0 || state.app;
  return (
    <div className={`${styles.page}`}>
      {head}
      <p className={`${styles.flush}`}>{t("intro")}</p>
      {state.blocked && (
        <Alert tone="warning" title={t("neededTitle")}>
          {!usable ? t("neededSetUpBody") : state.passkeys > 0 && state.app ? t("neededUseBothBody") : state.app ? t("neededUseAppBody") : t("neededUsePasskeyBody")}
        </Alert>
      )}

      <section aria-labelledby="security-passkeys" className={`${styles.section}`}>
        <h2 id="security-passkeys" className={`ma-title-2 ${styles.flush}`}>
          {t("passkeysHeading")}
        </h2>
        <p className={`${styles.flush}`}>{t("passkeyCount", { count: state.passkeys })}</p>
        {state.passkeys > 0 && !state.strong ? (
          <>
            <div className="ma-card-actions">
              <Button variant={state.blocked ? "primary" : "secondary"} isUnavailable={busy !== null} onPress={() => void signInWithPasskey()}>
                {busy === "passkey" ? t("usingPasskey") : t("usePasskey")}
              </Button>
            </div>
            {problem?.startsWith("passkey") && alert}
          </>
        ) : state.blocked && state.app ? (
          // A person who must use their app first can't add a passkey until they have.
          <p className={`${styles.flush}`}>{t("passkeyAfterApp")}</p>
        ) : (
          <p className={`${styles.flush}`}>
            <Link className={`ma-btn ${styles.buttonLink}${state.blocked && view === "main" ? " ma-btn-primary" : ""}`} href="/account/passkeys">
              {state.passkeys > 0 ? t("managePasskeys") : t("addPasskey")}
            </Link>
          </p>
        )}
      </section>

      <section aria-labelledby="security-app" className={`${styles.section}`}>
        <h2 id="security-app" className={`ma-title-2 ${styles.flush}`}>
          {t("appHeading")}
        </h2>
        <p className={`${styles.flush}`}>{t("appIntro")}</p>
        {state.app && state.strong && <p className={`${styles.flush}`}>{t("appIsOn")}</p>}
        {state.app && !state.strong && (
          <>
            {/* With a passkey too, the passkey is the screen's primary action. */}
            {codeForm(t("checkCode"), state.passkeys === 0)}
            <Button
              variant="quiet"
              onPress={() => {
                setBackup(!backup);
                setCode("");
                setCodeProblem(null);
                setProblem(null);
              }}
            >
              {backup ? t("useAppCode") : t("useBackupCode")}
            </Button>
          </>
        )}
        {!state.app && view === "main" && !(state.blocked && state.passkeys > 0) && (
          <>
            <div className="ma-card-actions">
              <Button isUnavailable={busy !== null} onPress={() => void startApp()}>
                {busy === "starting" ? t("starting") : t("setUpApp")}
              </Button>
            </div>
            {problem === "failed" && alert}
          </>
        )}
        {view === "setup" && setup && (
          <div className={`${styles.section}`}>
            <h3 ref={viewHeading} tabIndex={-1} className={`ma-card-title ${styles.flush}`}>
              {t("setupHeading")}
            </h3>
            <p className={`${styles.flush}`}>{t("setupStepKey")}</p>
            <p className={`${styles.key}`}>{grouped(setup.key)}</p>
            <div className="ma-card-actions">
              <Button onPress={() => void copyKey()}>{t("copyKey")}</Button>
              <a className={`ma-btn ${styles.buttonLink}`} href={setup.uri}>
                {t("openSetupLink")}
              </a>
            </div>
            <p className={`ma-small ma-muted ${styles.flush}`}>{t("setupLinkHelp")}</p>
            <p className={`${styles.flush}`}>{t("setupStepCode")}</p>
            {codeForm(t("turnOn"), true)}
          </div>
        )}
        {status}
      </section>
    </div>
  );
}
