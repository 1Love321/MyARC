"use client";
import { Menu, X } from "lucide-react";
import type { ReactNode } from "react";
import { Dialog, DialogTrigger, Modal, ModalOverlay } from "react-aria-components";
import { Button } from "./Button";

interface ShellDrawerProps {
  openLabel: string;
  closeLabel: string;
  dialogLabel: string;
  children: ReactNode;
}

/** Below 64em the sidebar opens as a modal drawer; React Aria returns focus to the menu button on close. */
export function ShellDrawer({ openLabel, closeLabel, dialogLabel, children }: ShellDrawerProps) {
  return (
    <DialogTrigger>
      <span className="ma-menu-button">
        <Button variant="quiet" icon={Menu}>
          {openLabel}
        </Button>
      </span>
      <ModalOverlay className="ma-scrim" isDismissable>
        <Modal className="ma-drawer">
          <Dialog aria-label={dialogLabel} className="ma-drawer-dialog">
            {({ close }) => (
              // Following a link closes the drawer.
              // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- the links inside handle the keyboard; their clicks bubble here
              <div onClick={(event) => (event.target as Element).closest("a") && close()}>
                <Button slot="close" variant="quiet" icon={X}>
                  {closeLabel}
                </Button>
                {children}
              </div>
            )}
          </Dialog>
        </Modal>
      </ModalOverlay>
    </DialogTrigger>
  );
}
