"use client";
import { Check } from "lucide-react";
import type { ReactNode } from "react";
import { Checkbox as AriaCheckbox, type CheckboxProps as AriaCheckboxProps } from "react-aria-components";

export interface CheckboxProps extends Omit<AriaCheckboxProps, "className" | "style" | "children"> {
  /** A positive statement of what "on" means. */
  children: ReactNode;
}

export function Checkbox({ children, ...props }: CheckboxProps) {
  return (
    <AriaCheckbox {...props} className="ma-check">
      <span className="ma-check-box" aria-hidden>
        <Check className="ma-check-mark" strokeWidth={3} />
      </span>
      {children}
    </AriaCheckbox>
  );
}
