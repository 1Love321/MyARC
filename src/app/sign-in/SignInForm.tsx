"use client";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Form } from "react-aria-components";
import { Alert, Button, TextField, type AlertTone } from "@/ui";
import styles from "./sign-in.module.css";

type Step = "email" | "code";
type Notice = "newCodeSent" | "wrong" | "expired" | "tooMany" | "rate" | "failed";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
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

const noticeFor = (status: number, code?: string): Notice => {
  if (status === 429) return "rate";
  if (code === "INVALID_OTP") return "wrong";
  if (code === "OTP_EXPIRED") return "expired";
  if (code === "TOO_MANY_ATTEMPTS") return "tooMany";
  return "failed";
};

const tones: Record<Notice, AlertTone> = {
  newCodeSent: "success",
  wrong: "danger",
  expired: "danger",
  tooMany: "danger",
  rate: "warning",
  failed: "danger",
};

export function SignInForm() {
  const t = useTranslations("signIn");
  const router = useRouter();
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);

  // Moving to the other step puts focus on its heading, so screen readers read the new step.
  useEffect(() => {
    if (moved.current) heading.current?.focus();
    moved.current = true;
  }, [step]);

  const notices: Record<Notice, { title: string; body: string }> = {
    newCodeSent: { title: t("newCodeSent"), body: t("newCodeSentBody") },
    wrong: { title: t("wrongTitle"), body: t("wrongBody") },
    expired: { title: t("expiredTitle"), body: t("expiredBody") },
    tooMany: { title: t("tooManyTitle"), body: t("tooManyBody") },
    rate: { title: t("rateTitle"), body: t("rateBody") },
    failed: { title: t("failedTitle"), body: t("failedBody") },
  };

  async function sendCode(again: boolean) {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    const result = await post("/email-otp/send-verification-otp", { email: email.trim(), type: "sign-in" });
    setBusy(false);
    if (result.status !== 200) return setNotice(noticeFor(result.status, result.code));
    setCode("");
    if (again) setNotice("newCodeSent");
    else setStep("code");
  }

  async function signIn() {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    const result = await post("/sign-in/email-otp", { email: email.trim(), otp: digitsOf(code) });
    if (result.status === 200) {
      router.push("/");
      router.refresh();
      return;
    }
    setBusy(false);
    setNotice(noticeFor(result.status, result.code));
  }

  function startOver() {
    setNotice(null);
    setCode("");
    setStep("email");
  }

  const codeRejected = notice === "wrong" || notice === "expired" || notice === "tooMany";
  const alert = notice && (
    <Alert tone={tones[notice]} title={notices[notice].title}>
      {notices[notice].body}
    </Alert>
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
          autoComplete="email"
          isRequired
          value={email}
          onChange={setEmail}
          validate={(value) => (EMAIL.test(value.trim()) ? null : t("emailError"))}
        />
        <div className={`${styles.actions}`}>
          <Button type="submit" variant="primary" aria-busy={busy || undefined}>
            {busy ? t("sending") : t("sendCode")}
          </Button>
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
      <div className={`${styles.code}`}>
        <TextField
          label={t("codeLabel")}
          description={t("codeHelp")}
          errorMessage={codeRejected ? notices[notice].title : t("codeError")}
          name="code"
          autoComplete="one-time-code"
          inputMode="numeric"
          isRequired
          isInvalid={codeRejected}
          value={code}
          onChange={(value) => {
            setCode(value);
            if (codeRejected) setNotice(null);
          }}
          validate={(value) => (/^\d{6}$/.test(digitsOf(value)) ? null : t("codeError"))}
        />
      </div>
      <div className={`${styles.actions}`}>
        <Button type="submit" variant="primary" aria-busy={busy || undefined}>
          {busy ? t("signingIn") : t("signIn")}
        </Button>
        <Button onPress={() => void sendCode(true)}>{t("newCode")}</Button>
        <Button
          variant="quiet"
          onPress={startOver}
        >
          {t("otherEmail")}
        </Button>
      </div>
    </Form>
  );
}
