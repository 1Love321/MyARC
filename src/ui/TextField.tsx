"use client";
import { CircleAlert } from "lucide-react";
import { FieldError, Input, Label, Text, TextArea, TextField as AriaTextField, type TextFieldProps as AriaTextFieldProps } from "react-aria-components";

export interface TextFieldProps extends Omit<AriaTextFieldProps, "className" | "style" | "children"> {
  label: string;
  description?: string;
  /** Shown under the field when it is invalid; says how to fix it. */
  errorMessage?: string;
  /** Mono and uppercase; still accepts lowercase input. */
  callsign?: boolean;
  /** A one-time code: no spellcheck or autocorrect. */
  code?: boolean;
  /** Several lines of text, such as a message: a text area five lines high that the person can make taller. */
  multiline?: boolean;
}

const callsignInputProps = { autoCapitalize: "characters", autoCorrect: "off", spellCheck: false } as const;
const codeInputProps = { autoCorrect: "off", spellCheck: false } as const;

export function TextField({ label, description, errorMessage, callsign, code, multiline, ...props }: TextFieldProps) {
  return (
    <AriaTextField {...props} className="ma-field">
      <Label className="ma-label">{label}</Label>
      {description && (
        <Text slot="description" className="ma-help">
          {description}
        </Text>
      )}
      {multiline ? (
        <TextArea className="ma-input ma-textarea" rows={5} />
      ) : (
        <Input
          className={callsign ? "ma-input ma-input-callsign" : "ma-input"}
          {...(callsign ? callsignInputProps : code ? codeInputProps : {})}
        />
      )}
      <FieldError className="ma-error">
        {({ validationErrors }) => (
          <>
            <CircleAlert className="ma-icon" aria-hidden />
            <span>{errorMessage ?? validationErrors.join(" ")}</span>
          </>
        )}
      </FieldError>
    </AriaTextField>
  );
}
