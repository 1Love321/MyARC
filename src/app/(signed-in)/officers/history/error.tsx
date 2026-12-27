"use client";
import { useTranslations } from "next-intl";
import { Alert, Button } from "@/ui";

// The page's error state, without the shell, which reads the database too: says what happened and what to do next, with a retry (.claude/rules/ui.md).
export default function OfficerHistoryError({ reset }: { error: Error; reset: () => void }) {
  const t = useTranslations("officerHistory");
  return (
    <main className="ma-main">
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <Alert
        tone="danger"
        title={t("errorTitle")}
        action={
          <Button variant="primary" onPress={reset}>
            {t("tryAgain")}
          </Button>
        }
      >
        {t("errorBody")}
      </Alert>
    </main>
  );
}
