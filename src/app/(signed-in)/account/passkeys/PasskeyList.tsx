"use client";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Form } from "react-aria-components";
import { authClient, isCancelled } from "@/lib/auth/client";
import { Alert, Button, ConfirmDialog, TextField, type AlertTone } from "@/ui";
import styles from "./passkeys.module.css";

export interface PasskeyRow {
  id: string;
  name: string | null;
  /** The date it was added, already formatted in the club's time zone. */
  added: string;
}

type AddNotice = "added" | "cancelled" | "duplicate" | "addFailed";
type Busy = "adding" | "renaming" | "removing" | null;

const addTones: Record<AddNotice, AlertTone> = { added: "success", cancelled: "warning", duplicate: "warning", addFailed: "danger" };

/** Longest passkey name the field takes; longer typing or pasting stops there, so there is no error to show. */
const NAME_MAX = 60;

export function PasskeyList({ passkeys }: { passkeys: PasskeyRow[] }) {
  const t = useTranslations("passkeys");
  const router = useRouter();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<Busy>(null);
  // Each result shows next to the action it answers.
  const [addNotice, setAddNotice] = useState<AddNotice | null>(null);
  const [renamed, setRenamed] = useState<string | null>(null);
  const [renameFailed, setRenameFailed] = useState(false);
  const [removed, setRemoved] = useState(false);
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [removing, setRemoving] = useState<PasskeyRow | null>(null);
  const [removeFailed, setRemoveFailed] = useState(false);
  // Where focus goes once the control that had it is gone: a row's Rename button, or the removal message.
  // It is set before the re-render that removes the control and used once that render is on screen.
  const focusAfter = useRef<string | null>(null);
  const setFocusAfter = (target: string) => (focusAfter.current = target);
  const removedBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const target = focusAfter.current;
    if (!target) return;
    focusAfter.current = null;
    if (target === "removed") removedBox.current?.focus();
    else document.getElementById(`rename-${target}`)?.focus();
  });

  const addNotices: Record<AddNotice, { title: string; body: string }> = {
    added: { title: t("addedTitle"), body: t("addedBody") },
    cancelled: { title: t("cancelledTitle"), body: t("cancelledBody") },
    duplicate: { title: t("duplicateTitle"), body: t("duplicateBody") },
    addFailed: { title: t("addFailedTitle"), body: t("addFailedBody") },
  };
  const label = (row: PasskeyRow) => row.name || t("unnamed");

  function clearNotices() {
    setAddNotice(null);
    setRenamed(null);
    setRenameFailed(false);
    setRemoved(false);
  }

  async function add() {
    if (busy) return;
    setBusy("adding");
    clearNotices();
    // Without a typed name, the date tells this passkey from the next one.
    const today = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" }).format(new Date());
    const result = await authClient.passkey.addPasskey({ name: name.trim() || t("defaultName", { date: today }) });
    setBusy(null);
    if (result?.error) {
      const code = "code" in result.error ? result.error.code : undefined;
      return setAddNotice(code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED" ? "duplicate" : isCancelled(code) ? "cancelled" : "addFailed");
    }
    setName("");
    setAddNotice("added");
    router.refresh();
  }

  function stopEditing(id: string) {
    setEditing(null);
    setRenameFailed(false);
    setFocusAfter(id);
  }

  async function rename() {
    if (busy || !editing) return;
    setBusy("renaming");
    clearNotices();
    const result = await authClient.passkey.updatePasskey({ id: editing.id, name: editing.name.trim() || t("unnamed") });
    setBusy(null);
    if (result.error) return setRenameFailed(true);
    setRenamed(editing.id);
    stopEditing(editing.id);
    router.refresh();
  }

  async function remove() {
    if (busy || !removing) return;
    setBusy("removing");
    clearNotices();
    setRemoveFailed(false);
    const result = await authClient.passkey.deletePasskey({ id: removing.id });
    setBusy(null);
    if (result.error) return setRemoveFailed(true);
    setRemoving(null);
    setRemoved(true);
    setFocusAfter("removed");
    router.refresh();
  }

  return (
    <div className={`${styles.page}`}>
      <div className={`ma-pagehead ${styles.flush}`}>
        <h1 className={`ma-title-1 ${styles.flush}`}>{t("title")}</h1>
      </div>
      <p className={`${styles.flush}`}>{t("intro")}</p>

      <section aria-labelledby="your-passkeys" className={`${styles.section}`}>
        <h2 id="your-passkeys" className={`ma-title-2 ${styles.flush}`}>
          {t("listHeading")}
        </h2>
        <div ref={removedBox} tabIndex={-1} className={`${styles.notice}`}>
          {removed && (
            <Alert tone="success" title={t("removedTitle")}>
              {t("removedBody")}
            </Alert>
          )}
        </div>
        {passkeys.length === 0 ? (
          <p className={`ma-muted ${styles.flush}`}>{t("empty")}</p>
        ) : (
          <ul className={`${styles.list}`}>
            {passkeys.map((row) => (
              <li key={row.id} className="ma-card">
                {editing?.id === row.id ? (
                  <Form
                    className={`${styles.section}`}
                    onSubmit={(event) => {
                      event.preventDefault();
                      void rename();
                    }}
                  >
                    <TextField
                      label={t("nameLabel")}
                      name="passkeyName"
                      // eslint-disable-next-line jsx-a11y/no-autofocus -- the field replaces the Rename button that had focus
                      autoFocus
                      value={editing.name}
                      onChange={(value) => setEditing({ id: row.id, name: value })}
                      maxLength={NAME_MAX}
                    />
                    {renameFailed && (
                      <Alert tone="danger" title={t("renameFailedTitle")}>
                        {t("renameFailedBody")}
                      </Alert>
                    )}
                    <div className="ma-card-actions">
                      <Button type="submit" isUnavailable={busy !== null}>
                        {busy === "renaming" ? t("renaming") : t("saveName")}
                      </Button>
                      <Button variant="quiet" isUnavailable={busy !== null} onPress={() => stopEditing(row.id)}>
                        {t("cancel")}
                      </Button>
                    </div>
                    <p role="status" className={`ma-small ma-muted ${styles.flush}`}>
                      {busy === "renaming" ? t("renaming") : ""}
                    </p>
                  </Form>
                ) : (
                  <div className={`${styles.section}`}>
                    <div className={`${styles.row}`}>
                      <div>
                        <h3 className={`ma-card-title ${styles.name}`}>{label(row)}</h3>
                        <p className={`ma-small ma-muted ${styles.flush}`}>{t("added", { date: row.added })}</p>
                      </div>
                      <div className={`ma-card-actions ${styles.actions}`}>
                        <Button
                          id={`rename-${row.id}`}
                          aria-label={t("renameLabel", { name: label(row) })}
                          isUnavailable={busy !== null}
                          onPress={() => {
                            clearNotices();
                            setEditing({ id: row.id, name: row.name ?? "" });
                          }}
                        >
                          {t("rename")}
                        </Button>
                        {/* Quiet and set apart, so the destructive action isn't mistaken for Rename. */}
                        <Button
                          variant="quiet"
                          aria-label={t("removeLabel", { name: label(row) })}
                          isUnavailable={busy !== null}
                          onPress={() => setRemoving(row)}
                        >
                          {t("remove")}
                        </Button>
                      </div>
                    </div>
                    {renamed === row.id && (
                      <Alert tone="success" title={t("renamedTitle")}>
                        {t("renamedBody")}
                      </Alert>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="add-passkey" className={`${styles.section}`}>
        <h2 id="add-passkey" className={`ma-title-2 ${styles.flush}`}>
          {t("addHeading")}
        </h2>
        <Form
          className={`${styles.section}`}
          onSubmit={(event) => {
            event.preventDefault();
            void add();
          }}
        >
          <TextField
            label={t("nameLabel")}
            description={t("nameHelp")}
            name="newPasskeyName"
            value={name}
            onChange={setName}
            maxLength={NAME_MAX}
          />
          <div className="ma-card-actions">
            <Button type="submit" variant="primary" isUnavailable={busy !== null}>
              {busy === "adding" ? t("adding") : t("add")}
            </Button>
          </div>
          {/* Always mounted, so screen readers announce the busy text. */}
          <p role="status" className={`ma-small ma-muted ${styles.flush}`}>
            {busy === "adding" ? t("adding") : ""}
          </p>
          {addNotice && (
            <Alert tone={addTones[addNotice]} title={addNotices[addNotice].title}>
              {addNotices[addNotice].body}
            </Alert>
          )}
        </Form>
      </section>

      <ConfirmDialog
        isOpen={removing !== null}
        onOpenChange={(open) => {
          if (open) return;
          setRemoving(null);
          setRemoveFailed(false);
        }}
        title={removing ? t("removeTitle", { name: label(removing) }) : ""}
        confirmLabel={t("removeConfirm")}
        cancelLabel={t("keep")}
        onConfirm={() => void remove()}
        busyText={busy === "removing" ? t("removing") : undefined}
        error={removeFailed ? t("removeFailed") : undefined}
      >
        {t("removeBody")}
      </ConfirmDialog>
    </div>
  );
}
