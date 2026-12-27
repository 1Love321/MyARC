import { CircleCheck, CircleX, Clock, Info, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export type StatusTone = "success" | "warning" | "danger" | "info";

const icons: Record<StatusTone, LucideIcon> = { success: CircleCheck, warning: Clock, danger: CircleX, info: Info };

export interface StatusBadgeProps {
  tone: StatusTone;
  /** One or two words: "Active", "Grace period". */
  children: ReactNode;
}

/** A status never shows by color alone: the icon is fixed by the tone and the word is always there. */
export function StatusBadge({ tone, children }: StatusBadgeProps) {
  const Icon = icons[tone];
  return (
    <span className={`ma-badge ma-badge-${tone}`}>
      <Icon className="ma-icon" aria-hidden />
      {children}
    </span>
  );
}
