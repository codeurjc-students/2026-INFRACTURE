import { useId, useState } from "react";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "~/components/ui/field";
import { Input } from "~/components/ui/input";
import type { ParameterContractDTO } from "~/features/component-catalogue/model/TemplateContractDTO";
import type { ValidationIssueDTO } from "../model/ValidationIssueDTO";
import IssueNote from "./issue-note";

// Parameters are integers: an optional minus sign and digits, nothing else.
const WHOLE_NUMBER = /^-?\d+$/;

// One numeric parameter of a contract, for a node or for the load. It keeps what the user types apart
// from the graph value, so the field does not jump while typing, and only ever sends whole numbers
// inside the range.
export default function ParameterField({
  parameter,
  value,
  issue,
  onChange,
}: Readonly<{
  parameter: ParameterContractDTO;
  value: number | undefined;
  issue: ValidationIssueDTO | undefined;
  onChange: (value: number | undefined) => void;
}>) {
  const id = useId();
  const [text, setText] = useState(value === undefined ? "" : String(value));
  const clamp = (number: number) =>
    Math.min(Math.max(number, parameter.min), parameter.max);
  const whole = WHOLE_NUMBER.test(text);
  let inputError: string | undefined;
  if (text !== "" && !whole) {
    inputError = "Use a whole number.";
  } else if (whole && clamp(Number(text)) !== Number(text)) {
    inputError = `Use a value from ${parameter.min} to ${parameter.max}.`;
  }
  const rangeText = parameter.unit
    ? `${parameter.min}–${parameter.max} ${parameter.unit}`
    : `${parameter.min}–${parameter.max}`;
  // The help or error text, plus the contract issue when there is one.
  const describedBy = issue ? `${id}-help ${id}-issue` : `${id}-help`;

  return (
    <Field data-invalid={Boolean(inputError) || undefined}>
      <div className="flex items-baseline justify-between gap-2">
        <FieldLabel htmlFor={id}>{parameter.label}</FieldLabel>
        {parameter.unit && (
          <span className="font-mono text-xs text-muted-foreground">
            {parameter.unit}
          </span>
        )}
      </div>
      <Input
        id={id}
        type="number"
        inputMode="numeric"
        step={1}
        min={parameter.min}
        max={parameter.max}
        value={text}
        className="font-mono tabular-nums"
        aria-invalid={Boolean(inputError) || undefined}
        aria-describedby={describedBy}
        onChange={(event) => {
          const next = event.target.value;
          setText(next);
          // Only whole numbers inside the contract reach the graph; the field settles on blur.
          if (next === "") onChange(undefined);
          else if (WHOLE_NUMBER.test(next)) onChange(clamp(Number(next)));
        }}
        // On blur: the default if empty, the nearest limit if out of range, the last valid value if not whole.
        onBlur={() => {
          let settled = value ?? parameter.defaultValue;
          if (text === "") settled = parameter.defaultValue;
          else if (whole) settled = clamp(Number(text));
          setText(String(settled));
          onChange(settled);
        }}
      />
      {inputError ? (
        <FieldError id={`${id}-help`}>{inputError}</FieldError>
      ) : (
        <FieldDescription id={`${id}-help`}>
          {`${parameter.description} (${rangeText})`}
        </FieldDescription>
      )}
      {issue && !inputError && (
        <IssueNote
          id={`${id}-issue`}
          severity={issue.severity}
          message={issue.message}
        />
      )}
    </Field>
  );
}
