"use client";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { Button, ConfirmDialog } from "@/ui";
import { retireField } from "./actions";

/** Retires a question after a dialog that names it; the page then reloads with a status message. */
export function RetireButton({ typeId, fieldId, label }: { typeId: string; fieldId: string; label: string }) {
  const t = useTranslations("applicationFields");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  return (
    <form ref={form} action={retireField}>
      <input type="hidden" name="type" value={typeId} />
      <input type="hidden" name="fieldId" value={fieldId} />
      <Button variant="danger" onPress={() => setOpen(true)} aria-label={t("retireLabel", { label })}>
        {t("retire")}
      </Button>
      <ConfirmDialog
        isOpen={open}
        onOpenChange={setOpen}
        title={t("retireTitle", { label })}
        confirmLabel={t("retireConfirm")}
        cancelLabel={t("cancel")}
        busyText={busy ? t("retiring") : undefined}
        onConfirm={() => {
          setBusy(true);
          form.current?.requestSubmit();
        }}
      >
        {t("retireBody")}
      </ConfirmDialog>
    </form>
  );
}
