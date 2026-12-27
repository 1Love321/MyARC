"use client";
import { CircleX } from "lucide-react";
import { useId, type ReactNode } from "react";
import { Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { Button } from "./Button";

export interface ConfirmDialogProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  /** Names the thing: "Remove the passkey My phone?" */
  title: ReactNode;
  /** What happens, in one or two sentences. */
  children?: ReactNode;
  /** The verb and the thing: "Remove passkey". */
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => void;
  /** Set while the action runs: says what is happening, and the dialog can't be closed or confirmed again. */
  busyText?: string | undefined;
  /** Why the action failed, shown inside the dialog so the person can try again or cancel. */
  error?: ReactNode;
}

/**
 * Confirms a destructive action (docs/design/system/brand/3-layout.md, Feedback). Focus starts on
 * Cancel and returns to the opener on close; when the action removes the opener, the caller moves
 * focus to what replaced it, such as the status message.
 */
export function ConfirmDialog({ isOpen, onOpenChange, title, children, confirmLabel, cancelLabel, onConfirm, busyText, error }: ConfirmDialogProps) {
  const describedBy = useId();
  const isBusy = Boolean(busyText);
  return (
    // An alert dialog closes only by a choice or Escape, and not at all while the action runs.
    <ModalOverlay className="ma-scrim ma-dialog-scrim" isOpen={isOpen} onOpenChange={onOpenChange} isKeyboardDismissDisabled={isBusy}>
      <Modal className="ma-dialog">
        <Dialog
          role="alertdialog"
          className="ma-dialog-body"
          {...(children ? { "aria-describedby": describedBy } : {})}
        >
          <Heading slot="title" className="ma-title-3 ma-dialog-title">
            {title}
          </Heading>
          {children && (
            <div id={describedBy} className="ma-dialog-text">
              {children}
            </div>
          )}
          {error && (
            <div role="alert" className="ma-error">
              <CircleX className="ma-icon" aria-hidden />
              <span>{error}</span>
            </div>
          )}
          <div className="ma-card-actions">
            <Button variant="danger" isUnavailable={isBusy} onPress={onConfirm}>
              {confirmLabel}
            </Button>
            {/* eslint-disable-next-line jsx-a11y/no-autofocus -- a modal dialog must move focus into itself; the safe choice gets it */}
            <Button autoFocus isUnavailable={isBusy} onPress={() => onOpenChange(false)}>
              {cancelLabel}
            </Button>
          </div>
          {/* Always mounted, so screen readers announce the busy text. */}
          <p role="status" className="ma-small ma-muted ma-dialog-text ma-dialog-status">
            {busyText ?? ""}
          </p>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
