"use client";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Button as AriaButton, type ButtonProps as AriaButtonProps } from "react-aria-components";

export type ButtonVariant = "primary" | "secondary" | "quiet" | "danger";

const variantClass: Record<ButtonVariant, string> = {
  primary: " ma-btn-primary",
  secondary: "",
  quiet: " ma-btn-quiet",
  danger: " ma-btn-danger",
};

export interface ButtonProps extends Omit<AriaButtonProps, "className" | "style" | "children" | "isDisabled"> {
  /** A verb plus the thing: "Record payment". */
  children: ReactNode;
  variant?: ButtonVariant;
  icon?: LucideIcon;
  /** Only inside dense tables and toolbars. */
  compact?: boolean;
  /** The action can't run: the button stays focusable, says aria-disabled and ignores presses. Explain why next to it. */
  isUnavailable?: boolean;
}

const unavailableProps = { "aria-disabled": true, type: "button" } as const;

export function Button({ children, variant = "secondary", icon: Icon, compact, isUnavailable, onPress, ...props }: ButtonProps) {
  return (
    <AriaButton
      {...props}
      {...(isUnavailable ? unavailableProps : onPress ? { onPress } : {})}
      className={`ma-btn${variantClass[variant]}${compact ? " ma-btn-compact" : ""}`}
    >
      {Icon && <Icon className="ma-icon" aria-hidden />}
      {children}
    </AriaButton>
  );
}
