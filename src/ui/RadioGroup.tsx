"use client";
import { CircleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { FieldError, Label, Radio, RadioGroup as AriaRadioGroup, Text, type RadioGroupProps as AriaRadioGroupProps } from "react-aria-components";

export interface RadioOption {
  id: string;
  label: string;
  /** More about the option, shown under its label and read with it: a price, a term, who it is for. */
  details?: ReactNode;
}

export interface RadioGroupProps extends Omit<AriaRadioGroupProps, "className" | "style" | "children" | "value" | "onChange"> {
  label: string;
  options: RadioOption[];
  value?: string | null;
  onChange?: (value: string) => void;
  description?: string;
  /** Shown under the group when it is invalid; says how to fix it. */
  errorMessage?: string;
}

/** One choice from a few options, each visible with its details: docs/design/system/components/RadioGroup/README.md. */
export function RadioGroup({ label, options, description, errorMessage, value, onChange, ...props }: RadioGroupProps) {
  return (
    <AriaRadioGroup {...props} {...(value !== undefined ? { value } : {})} onChange={(next) => onChange?.(next)} className="ma-field ma-radios">
      <Label className="ma-label">{label}</Label>
      {description && (
        <Text slot="description" className="ma-help">
          {description}
        </Text>
      )}
      {options.map((option) => (
        <Radio key={option.id} value={option.id} className="ma-radio">
          <span className="ma-radio-dot" aria-hidden />
          <span className="ma-radio-text">
            <span className="ma-radio-label">{option.label}</span>
            {option.details && <span className="ma-help">{option.details}</span>}
          </span>
        </Radio>
      ))}
      <FieldError className="ma-error">
        {({ validationErrors }) => (
          <>
            <CircleAlert className="ma-icon" aria-hidden />
            <span>{errorMessage ?? validationErrors.join(" ")}</span>
          </>
        )}
      </FieldError>
    </AriaRadioGroup>
  );
}
