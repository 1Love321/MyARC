"use client";
import { KeyRound } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Form } from "react-aria-components";
import { authClient, isCancelled } from "@/lib/auth/client";
import { Alert, Button, TextField, type AlertTone } from "@/ui";
import styles from "./sign-in.module.css";

type Step = "email" | "code";
type Busy = "sending" | "sendingNew" | "signingIn" | "passkey" | null;
type Notice = "newCodeSent" | "wrong" | "expired" | "tooMany" | "rate" | "failed" | "signInFailed" | "passkeyCancelled" | "passkeyFailed";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Better Auth lets each code be tried this many times (src/lib/auth).
const TRIES_PER_CODE = 3;
// A pasted code may carry spaces or dashes; only the digits count.
const digitsOf = (code: string) => code.replace(/[\s-]/g, "");

async function post(path: string, body: object): Promise<{ status: number; code?: string }> {
  try {
    const response = await fetch(`/api/auth${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = (await response.json().catch(() => ({}))) as { code?: string };
    return { status: response.status, ...(data.code ? { code: data.code } : {}) };
  } catch {
    return { status: 0 };
  }
}

function noticeFor(status: number, code: string | undefined, failed: Notice): Notice {
  if (status === 429) return "rate";
  if (code === "INVALID_OTP") return "wrong";
  if (code === "OTP_EXPIRED") return "expired";
  if (code === "TOO_MANY_ATTEMPTS") return "tooMany";
  return failed;
}

const tones: Record<Notice, AlertTone> = {
  newCodeSent: "success",
  wrong: "danger",
  expired: "danger",
  tooMany: "danger",
  rate: "warning",
  failed: "danger",
  signInFailed: "danger",
  // A closed prompt is usually the member choosing so; it is announced politely (role="status").
  passkeyCancelled: "info",
  passkeyFailed: "danger",
};

// The passkey button shows only where the browser has WebAuthn; the server render leaves it out.
const noSubscription = () => () => {};
const hasWebAuthn = () => typeof PublicKeyCredential !== "undefined";

export function SignInForm() {
  const t = useTranslations("signIn");
  const canUsePasskeys = useSyncExternalStore(noSubscription, hasWebAuthn, () => false);
  const router = useRouter();
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<Busy>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [wrongTries, setWrongTries] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const shownStep = useRef<Step>(step);
  // Counts step changes, so a reply that arrives after the member went back to the email step is dropped.
  const visit = useRef(0);

  // Moving to the other step puts focus on its heading, so screen readers read the new step.
  useEffect(() => {
    if (shownStep.current !== step) heading.current?.focus();
    shownStep.current = step;
  }, [step]);

  const notices: Record<Notice, { title: string; body: string }> = {
    newCodeSent: { title: t("newCodeSent"), body: t("newCodeSentBody") },
    wrong: { title: t("wrongTitle"), body: t("wrongBody") },
    expired: { title: t("expiredTitle"), body: t("expiredBody") },
    tooMany: { title: t("tooManyTitle"), body: t("tooManyBody") },
    rate: { title: t("rateTitle"), body: t("rateBody") },
    failed: { title: t("failedTitle"), body: t("failedBody") },
    signInFailed: { title: t("signInFailedTitle"), body: t("signInFailedBody") },
    passkeyCancelled: { title: t("passkeyCancelledTitle"), body: t("passkeyCancelledBody") },
    passkeyFailed: { title: t("passkeyFailedTitle"), body: t("passkeyFailedBody") },
  };

  function signedIn() {
    router.push("/");
    router.refresh();
  }

  // Where the browser can, passkeys are offered in the email field's autofill list (conditional mediation).
  // The request waits in the background; pressing "Sign in with a passkey" replaces it, and a failed
  // press offers autofill again. A replaced or failed autofill request says nothing.
  const alive = useRef(false);
  async function offerAutofill() {
    if (typeof PublicKeyCredential === "undefined" || !(await PublicKeyCredential.isConditionalMediationAvailable?.())) return;
    const result = await authClient.signIn.passkey({ autoFill: true });
    if (alive.current && result && !result.error) signedIn();
  }
  useEffect(() => {
    alive.current = true;
    void offerAutofill();
    return () => {
      alive.current = false;
    };
    // Started when the page first shows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function signInWithPasskey() {
    if (busy) return;
    setBusy("passkey");
    setNotice(null);
    const result = await authClient.signIn.passkey();
    if (result && !result.error) return signedIn();
    setBusy(null);
    const code = result?.error && "code" in result.error ? result.error.code : undefined;
    setNotice(isCancelled(code) ? "passkeyCancelled" : "passkeyFailed");
    void offerAutofill();
  }

  async function sendCode(again: boolean) {
    if (busy) return;
    setBusy(again ? "sendingNew" : "sending");
    setNotice(null);
    const started = visit.current;
    const result = await post("/email-otp/send-verification-otp", { email: email.trim(), type: "sign-in" });
    setBusy(null);
    if (visit.current !== started) return;
    if (result.status !== 200) return setNotice(noticeFor(result.status, result.code, "failed"));
    setCode("");
    setWrongTries(0);
    if (again) setNotice("newCodeSent");
    else setStep("code");
  }

  async function signIn() {
    if (busy) return;
    setBusy("signingIn");
    setNotice(null);
    const started = visit.current;
    const result = await post("/sign-in/email-otp", { email: email.trim(), otp: digitsOf(code) });
    if (visit.current !== started) return setBusy(null);
    if (result.status === 200) return signedIn();
    setBusy(null);
    let next = noticeFor(result.status, result.code, "signInFailed");
    if (next === "wrong") {
      // The last allowed try used the code up; say so now rather than invite another try.
      const tries = wrongTries + 1;
      setWrongTries(tries);
      if (tries >= TRIES_PER_CODE) next = "tooMany";
    }
    setNotice(next);
  }

  function startOver() {
    visit.current += 1;
    setNotice(null);
    setCode("");
    setWrongTries(0);
    setStep("email");
  }

  const codeRejected = notice === "wrong" || notice === "expired" || notice === "tooMany";
  const alert = notice && (
    <Alert tone={tones[notice]} title={notices[notice].title}>
      {notices[notice].body}
    </Alert>
  );
  // Always mounted, so screen readers announce the busy text.
  const status = (
    <p role="status" className={`ma-small ma-muted ${styles.status}`}>
      {busy === "sending"
        ? t("sending")
        : busy === "sendingNew"
          ? t("sendingNew")
          : busy === "signingIn"
            ? t("signingIn")
            : busy === "passkey"
              ? t("passkeySigningIn")
              : ""}
    </p>
  );

  if (step === "email") {
    return (
      <Form
        className={`${styles.form}`}
        onSubmit={(event) => {
          event.preventDefault();
          void sendCode(false);
        }}
      >
        <h1 ref={heading} tabIndex={-1} className={`ma-title-1 ${styles.heading}`}>
          {t("title")}
        </h1>
        <p className={`${styles.intro}`}>{t("intro")}</p>
        {alert}
        <TextField
          label={t("emailLabel")}
          description={t("emailHelp")}
          errorMessage={t("emailError")}
          name="email"
          type="email"
          // "webauthn" lets the browser list passkeys here (conditional mediation).
          autoComplete="email webauthn"
          isRequired
          value={email}
          onChange={setEmail}
          validate={(value) => (EMAIL.test(value.trim()) ? null : t("emailError"))}
        />
        <div className={`${styles.actions}`}>
          <Button type="submit" variant="primary" isUnavailable={busy !== null}>
            {busy === "sending" ? t("sending") : t("sendCode")}
          </Button>
          {canUsePasskeys && (
            <Button icon={KeyRound} isUnavailable={busy !== null} onPress={() => void signInWithPasskey()}>
              {busy === "passkey" ? t("passkeySigningIn") : t("passkey")}
            </Button>
          )}
          {status}
        </div>
      </Form>
    );
  }

  return (
    <Form
      className={`${styles.form}`}
      onSubmit={(event) => {
        event.preventDefault();
        void signIn();
      }}
    >
      <h1 ref={heading} tabIndex={-1} className={`ma-title-1 ${styles.heading}`}>
        {t("codeTitle")}
      </h1>
      <p className={`${styles.intro}`}>{t("codeSent", { email: email.trim() })}</p>
      {alert}
      <TextField
        label={t("codeLabel")}
        description={t("codeHelp")}
        errorMessage={notice === "wrong" ? t("wrongField") : codeRejected ? t("newCodeField") : t("codeError")}
        name="code"
        code
        autoComplete="one-time-code"
        inputMode="numeric"
        isRequired
        // Only set while the server rejected the code: a defined isInvalid would switch off validate.
        {...(codeRejected ? { isInvalid: true } : {})}
        value={code}
        onChange={(value) => {
          setCode(value);
          if (notice === "wrong") setNotice(null);
        }}
        validate={(value) => (/^\d{6}$/.test(digitsOf(value)) ? null : t("codeError"))}
      />
      <div className={`${styles.actions}`}>
        <Button type="submit" variant="primary" isUnavailable={busy !== null}>
          {busy === "signingIn" ? t("signingIn") : t("signIn")}
        </Button>
        <Button isUnavailable={busy !== null} onPress={() => void sendCode(true)}>
          {busy === "sendingNew" ? t("sendingNew") : t("newCode")}
        </Button>
        <Button variant="quiet" isUnavailable={busy !== null} onPress={startOver}>
          {t("otherEmail")}
        </Button>
        {status}
      </div>
    </Form>
  );
}
