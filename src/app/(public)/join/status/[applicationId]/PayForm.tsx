"use client";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Button } from "@/ui";
import { payApplication } from "./actions";
import styles from "./status.module.css";

/** One button per connected processor; each sends the applicant to that processor's hosted checkout. A single one is the page's primary action. */
export function PayForm({ applicationId, statusKey, providers }: { applicationId: string; statusKey: string; providers: { name: string; label: string }[] }) {
  const t = useTranslations("applicationStatus");
  const [busy, setBusy] = useState<string | null>(null);
  // Back from the processor's page with the browser's Back button, the page comes from the cache with the buttons busy.
  useEffect(() => {
    const reset = (event: PageTransitionEvent) => event.persisted && setBusy(null);
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);
  return (
    <form
      action={payApplication}
      aria-busy={busy !== null}
      className={styles.actions}
      // The pressed button names the processor; it is read when the form is sent, before the buttons change.
      onSubmit={(event) => setBusy((event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") ?? providers[0]?.name ?? "")}
    >
      <input type="hidden" name="applicationId" value={applicationId} />
      <input type="hidden" name="key" value={statusKey} />
      {providers.map((provider) => (
        <Button key={provider.name} variant={providers.length === 1 ? "primary" : "secondary"} type="submit" name="provider" value={provider.name} isUnavailable={busy !== null}>
          {busy === provider.name ? t("payBusy") : t("payWith", { provider: provider.label })}
        </Button>
      ))}
    </form>
  );
}
