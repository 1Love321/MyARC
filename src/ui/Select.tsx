"use client";
import { Check, ChevronDown, CircleAlert } from "lucide-react";
import {
  Button,
  FieldError,
  Label,
  ListBox,
  ListBoxItem,
  Popover,
  Select as AriaSelect,
  SelectValue,
  Text,
  type Key,
  type SelectProps as AriaSelectProps,
} from "react-aria-components";

export interface SelectOption {
  id: string;
  label: string;
}

export interface SelectProps extends Omit<AriaSelectProps<SelectOption>, "className" | "style" | "children" | "selectionMode" | "value" | "onChange"> {
  label: string;
  options: SelectOption[];
  value?: string | null;
  onChange?: (value: string | null) => void;
  description?: string;
  /** Shown under the field when it is invalid; says how to fix it. */
  errorMessage?: string;
}

const below = "bottom start";

/** One choice from a list: docs/design/system/components/Select/README.md. */
export function Select({ label, options, description, errorMessage, value, onChange, ...props }: SelectProps) {
  return (
    <AriaSelect
      {...props}
      {...(value !== undefined ? { value } : {})}
      onChange={(key: Key | null) => onChange?.(key === null ? null : String(key))}
      className="ma-field ma-select"
    >
      <Label className="ma-label">{label}</Label>
      {description && (
        <Text slot="description" className="ma-help">
          {description}
        </Text>
      )}
      <Button className="ma-input ma-select-button">
        <SelectValue className="ma-select-value" />
        <ChevronDown className="ma-icon" aria-hidden />
      </Button>
      <FieldError className="ma-error">
        {({ validationErrors }) => (
          <>
            <CircleAlert className="ma-icon" aria-hidden />
            <span>{errorMessage ?? validationErrors.join(" ")}</span>
          </>
        )}
      </FieldError>
      {/* Opens below, never over the label; React Aria limits its height to the room there. */}
      <Popover className="ma-select-popover" placement={below} shouldFlip={false}>
        <ListBox className="ma-select-list" items={options}>
          {(option) => (
            <ListBoxItem className="ma-select-option" id={option.id} textValue={option.label}>
              {({ isSelected }) => (
                <>
                  {option.label}
                  {isSelected && <Check className="ma-icon" aria-hidden />}
                </>
              )}
            </ListBoxItem>
          )}
        </ListBox>
      </Popover>
    </AriaSelect>
  );
}
