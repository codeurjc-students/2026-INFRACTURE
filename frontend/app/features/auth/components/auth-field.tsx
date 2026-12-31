import { CircleAlertIcon } from "lucide-react";
import { useState, type CSSProperties, type ReactNode } from "react";
import { Field, FieldLabel } from "~/components/ui/field";
import { PASSWORD_MIN, PASSWORD_RULES, type FieldState } from "../live-check";

type ControlProps = {
  id: string;
  "aria-invalid": boolean;
  "aria-describedby"?: string;
};

type AuthFieldProps = {
  id: string;
  label: string;
  state: FieldState;
  // A short hint beside the label.
  note?: string;
  // An interactive link placed beside the label visually, after the input in Tab order.
  labelAction?: ReactNode;
  // What sits between the line and the message, with the id it is described by.
  details?: { id: string; content: ReactNode };
  // How close the value is to being long enough, from 0 to 1. The line fills up with it.
  progress?: number;
  // Whether to print the message, or leave it to the details, which already show what is missing.
  showMessage?: boolean;
  children: (props: ControlProps) => ReactNode;
};

const Tick = ({ className }: { className: string }) => (
  <svg className={className} viewBox="0 0 16 16" aria-hidden="true">
    <path d="M3.5 8.5 6.5 11.5 12.5 4.5" pathLength={1} />
  </svg>
);

// A field drawn as a label over one line. The line turns red or green with the verdict, and a wrong field
// says why under it.
export default function AuthField({
  id,
  label,
  state,
  note,
  labelAction,
  details,
  progress,
  showMessage = true,
  children,
}: AuthFieldProps) {
  const invalid = state.status === "invalid";
  const messageId = `${id}-message`;
  const printed = showMessage ? state.message : undefined;
  // The last message stays while it closes.
  const [message, setMessage] = useState(printed);
  if (invalid && printed !== message) setMessage(printed);

  const describedBy =
    [
      note ? `${id}-note` : undefined,
      details?.id,
      invalid && state.message ? messageId : undefined,
    ]
      .filter(Boolean)
      .join(" ") || undefined;

  return (
    <Field data-state={state.status}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {note && (
        <span className="note" id={`${id}-note`}>
          {note}
        </span>
      )}
      <div className="control">
        {children({ id, "aria-invalid": invalid, "aria-describedby": describedBy })}
        <span className="field-line" aria-hidden="true">
          {progress !== undefined && (
            <span className="meter" style={{ "--progress": progress } as CSSProperties} />
          )}
        </span>
        <Tick className="tick" />
      </div>
      {labelAction && <span className="field-action-slot">{labelAction}</span>}
      {details?.content}
      <div className="message" data-open={invalid && Boolean(printed)} aria-live="polite">
        <p aria-hidden={!invalid || !showMessage || undefined}>
          <CircleAlertIcon aria-hidden="true" />
          <span id={showMessage ? messageId : undefined}>
            <span className="sr-only">Error:</span>{" "}
            {message}
          </span>
        </p>
      </div>
      {/* The full message stays readable for screen readers when the details show it instead. */}
      {!showMessage && invalid && state.message && (
        <span className="sr-only" id={messageId}>
          Error: {state.message}
        </span>
      )}
    </Field>
  );
}

// The password rules of the server, ticked off one by one as the visitor types.
export function PasswordChecklist({ id, value }: { id: string; value: string }) {
  const count = Math.min([...value.normalize("NFC")].length, PASSWORD_MIN);
  return (
    <ul className="checklist" id={id}>
      {PASSWORD_RULES.map((rule, index) => {
        const met = rule.met(value);
        return (
          <li key={rule.label} data-met={met}>
            <Tick className="mark" />
            {rule.label}
            {index === 0 && !met && (
              <span className="count">
                {count}/{PASSWORD_MIN}
              </span>
            )}
            <span className="sr-only">{met ? " (done)" : " (missing)"}</span>
          </li>
        );
      })}
    </ul>
  );
}
