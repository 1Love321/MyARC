"use client";
import { Pencil } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Form } from "react-aria-components";
import { Alert, Button, Checkbox, ConfirmDialog, RadioGroup, Select, StatusBadge, TextField } from "@/ui";
import styles from "./gallery.module.css";
import { MembersTable } from "./MembersTable";

const INDIVIDUAL = "individual";
const FAMILY = "family";

export function Gallery() {
  const t = useTranslations("components");
  const [callsign, setCallsign] = useState("");
  const [status, setStatus] = useState("");
  const [sent, setSent] = useState(false);
  const [state, setState] = useState<string | null>(null);
  const [membership, setMembership] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteFailed, setDeleteFailed] = useState(false);
  const states = [
    { id: "AZ", label: t("selectAz") },
    { id: "CA", label: t("selectCa") },
    { id: "CO", label: t("selectCo") },
    { id: "NV", label: t("selectNv") },
    { id: "NM", label: t("selectNm") },
    { id: "UT", label: t("selectUt") },
  ];

  return (
    <div className={styles.sections}>
      <section aria-labelledby="form-heading" className={styles.section}>
        <h2 id="form-heading" className="ma-title-2">
          {t("formHeading")}
        </h2>
        <Form
          className={`${styles.section}`}
          onSubmit={(event) => {
            event.preventDefault();
            setStatus(t("saved", { callsign: callsign.trim().toUpperCase() }));
          }}
        >
          <TextField
            label={t("callsignLabel")}
            description={t("callsignHelp")}
            name="callsign"
            callsign
            isRequired
            value={callsign}
            onChange={setCallsign}
            validate={(value) => (value.trim() ? null : t("callsignError"))}
          />
          <Checkbox name="directory">{t("directoryLabel")}</Checkbox>
          <RadioGroup
            label={t("radioLabel")}
            name="membership"
            isRequired
            errorMessage={t("radioError")}
            value={membership}
            onChange={setMembership}
            options={[
              { id: INDIVIDUAL, label: t("radioIndividual"), details: t("radioIndividualDetails") },
              { id: FAMILY, label: t("radioFamily"), details: t("radioFamilyDetails") },
            ]}
          />
          <div className={styles.row}>
            <Button type="submit" variant="primary">
              {t("save")}
            </Button>
            <Button onPress={() => setStatus(t("previewDone"))}>{t("preview")}</Button>
            <Button variant="quiet" icon={Pencil} onPress={() => setStatus(t("editDone"))}>
              {t("edit")}
            </Button>
          </div>
          {/* Always mounted, so screen readers announce each new message. */}
          <p role="status" className={styles.status}>
            {status}
          </p>
        </Form>
        <div className={styles.row}>
          <Button isUnavailable onPress={() => setSent(true)} aria-describedby="unavailable-why">
            {t("unavailable")}
          </Button>
          <p id="unavailable-why" className="ma-help">
            {t("unavailableWhy")}
          </p>
          {/* Never shown: an unavailable button ignores presses. The end-to-end test checks this. */}
          {sent && <p>{t("unavailablePressed")}</p>}
        </div>
        <TextField label={t("emailLabel")} type="email" defaultValue={t("emailValue")} isInvalid errorMessage={t("emailError")} />
      </section>

      <section aria-labelledby="select-heading" className={styles.section}>
        <h2 id="select-heading" className="ma-title-2">{t("selectHeading")}</h2>
        <form aria-labelledby="select-heading" className={styles.section}>
          <Select label={t("selectLabel")} description={t("selectHelp")} name="state" options={states} value={state} onChange={setState} />
          <Select label={t("selectInvalidLabel")} options={states} isInvalid errorMessage={t("selectError")} />
        </form>
      </section>

      <section aria-labelledby="badges-heading" className={styles.section}>
        <h2 id="badges-heading" className="ma-title-2">{t("badgesHeading")}</h2>
        <div className={styles.row}>
          <StatusBadge tone="success">{t("badgeActive")}</StatusBadge>
          <StatusBadge tone="warning">{t("badgeGrace")}</StatusBadge>
          <StatusBadge tone="danger">{t("badgeLapsed")}</StatusBadge>
          <StatusBadge tone="info">{t("badgePending")}</StatusBadge>
        </div>
      </section>

      <section aria-labelledby="table-heading" className={styles.section}>
        <h2 id="table-heading" className="ma-title-2">{t("tableHeading")}</h2>
        <MembersTable />
      </section>

      <section aria-labelledby="alerts-heading" className={styles.section}>
        <h2 id="alerts-heading" className="ma-title-2">{t("alertsHeading")}</h2>
        <Alert tone="info" title={t("alertInfoTitle")}>
          {t("alertInfoBody")}
        </Alert>
        <Alert tone="success" title={t("alertSuccessTitle")}>
          {t("alertSuccessBody")}
        </Alert>
        <Alert tone="warning" title={t("alertWarningTitle")}>
          {t("alertWarningBody")}
        </Alert>
        <Alert tone="danger" title={t("alertDangerTitle")}>
          {t("alertDangerBody")}
        </Alert>
      </section>

      <section aria-labelledby="dialog-heading" className={styles.section}>
        <h2 id="dialog-heading" className="ma-title-2">{t("dialogHeading")}</h2>
        <div>
          <Button onPress={() => setConfirming(true)}>{t("dialogOpen")}</Button>
        </div>
        <ConfirmDialog
          isOpen={confirming}
          onOpenChange={(open) => {
            setConfirming(open);
            setDeleteFailed(false);
          }}
          title={t("dialogTitle")}
          confirmLabel={t("dialogConfirm")}
          cancelLabel={t("dialogCancel")}
          // A sample: deleting takes a moment, then fails, to show the busy and error states.
          onConfirm={() => {
            setDeleting(true);
            setDeleteFailed(false);
            setTimeout(() => {
              setDeleting(false);
              setDeleteFailed(true);
            }, 1500);
          }}
          busyText={deleting ? t("dialogBusy") : undefined}
          error={deleteFailed ? t("dialogError") : undefined}
        >
          {t("dialogBody")}
        </ConfirmDialog>
      </section>
    </div>
  );
}
