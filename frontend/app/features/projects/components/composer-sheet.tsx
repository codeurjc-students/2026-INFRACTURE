import { CircleAlertIcon, GlobeIcon, LockIcon } from "lucide-react";
import { useId, useState, type CSSProperties, type ReactNode } from "react";
import { Form } from "react-router";
import AppHeader from "~/components/app-header";
import Notice from "~/components/notice";
import { Button } from "~/components/ui/button";
import { Field, FieldLabel } from "~/components/ui/field";
import { Input } from "~/components/ui/input";
import { Spinner } from "~/components/ui/spinner";
import { Textarea } from "~/components/ui/textarea";
import {
  DESCRIPTION_MAX_LENGTH,
  NAME_MAX_LENGTH,
  type DetailsFormResult,
} from "../details-form-data";
import type { ProjectVisibility } from "../model/ProjectDTO";
import "./composer-sheet.css";

const NAME_WARN_FROM = NAME_MAX_LENGTH - 4;
const DESCRIPTION_WARN_FROM = DESCRIPTION_MAX_LENGTH - 20;

const VISIBILITY_OPTIONS = [
  {
    value: "PRIVATE" as const,
    label: "Private",
    detail: "Only you and the administrator can see it.",
    Icon: LockIcon,
  },
  {
    value: "PUBLIC" as const,
    label: "Public",
    detail: "Anyone can look, but not edit or run it. Discover shows it once its cover has components.",
    Icon: GlobeIcon,
  },
];

// Counts characters as the backend does (code points), so emoji count as one.
function codePointLength(value: string) {
  return [...value].length;
}

type ComposerSheetProps = DetailsFormResult & {
  breadcrumb: ReactNode;
  placeholderTitle: string;
  subtitle: string;
  namePlaceholder: string;
  descriptionPlaceholder: string;
  errorTitle: string;
  submitLabel: string;
  pendingLabel: string;
  pending: boolean;
  cancel: ReactNode;
  // Draws stepped sheet edges behind the top of the card, echoing the project piles on /projects.
  stacked?: boolean;
  headMark?: ReactNode;
  barStart?: ReactNode;
  footnote?: string;
};

export function ComposerSheet({
  breadcrumb,
  placeholderTitle,
  subtitle,
  namePlaceholder,
  descriptionPlaceholder,
  error,
  nameError,
  errorTitle,
  submitLabel,
  pendingLabel,
  pending,
  cancel,
  stacked = false,
  headMark,
  barStart,
  footnote,
}: ComposerSheetProps) {
  const id = useId();
  const [name, setName] = useState("");
  const [nameLength, setNameLength] = useState(0);
  const [descriptionLength, setDescriptionLength] = useState(0);
  const title = name.trim();
  const hasNameError = Boolean(nameError);

  return (
    <div className="composer-shell">
      <AppHeader />
      <main className="composer-main">
        <div className="composer-wrap">
          {breadcrumb}
          <div
            className="composer-stack"
            data-stacked={stacked}
            data-typed={title.length > 0}
          >
            {stacked && (
              <>
                <span
                  aria-hidden="true"
                  className="composer-behind"
                  style={{ "--n": 1 } as CSSProperties}
                />
                <span
                  aria-hidden="true"
                  className="composer-behind"
                  style={{ "--n": 2 } as CSSProperties}
                />
              </>
            )}
            <Form method="post" noValidate className="composer-sheet">
              <header className="composer-head">
                <div className="composer-head-copy">
                  <h1
                    className="composer-title"
                    data-empty={title.length === 0}
                  >
                    {title || placeholderTitle}
                  </h1>
                  <p className="composer-subtitle">{subtitle}</p>
                </div>
                {headMark}
              </header>

              <Field className="composer-zone" data-invalid={hasNameError}>
                <div className="composer-zone-head">
                  <FieldLabel htmlFor={`${id}-name`}>Name</FieldLabel>
                  <span
                    aria-hidden="true"
                    className="composer-count"
                    data-near={nameLength >= NAME_WARN_FROM}
                    data-invalid={hasNameError}
                  >
                    {`${nameLength}/${NAME_MAX_LENGTH}`}
                  </span>
                </div>
                <Input
                  id={`${id}-name`}
                  name="name"
                  maxLength={NAME_MAX_LENGTH}
                  autoComplete="off"
                  autoFocus
                  required
                  placeholder={namePlaceholder}
                  aria-invalid={hasNameError}
                  aria-describedby={`${id}-name-help`}
                  onChange={(event) => {
                    setName(event.target.value);
                    setNameLength(codePointLength(event.target.value));
                  }}
                />
                <p
                  id={`${id}-name-help`}
                  className="composer-help"
                  data-invalid={hasNameError}
                >
                  {hasNameError && <CircleAlertIcon aria-hidden="true" />}
                  <span>
                    {nameError ?? `Up to ${NAME_MAX_LENGTH} characters.`}
                  </span>
                </p>
              </Field>

              <Field className="composer-zone" data-invalid={false}>
                <div className="composer-zone-head">
                  <FieldLabel htmlFor={`${id}-description`}>
                    Description
                  </FieldLabel>
                  <span
                    aria-hidden="true"
                    className="composer-count"
                    data-near={descriptionLength >= DESCRIPTION_WARN_FROM}
                  >
                    {`${descriptionLength}/${DESCRIPTION_MAX_LENGTH}`}
                  </span>
                </div>
                <Textarea
                  id={`${id}-description`}
                  name="description"
                  maxLength={DESCRIPTION_MAX_LENGTH}
                  rows={2}
                  placeholder={descriptionPlaceholder}
                  aria-describedby={`${id}-description-help`}
                  onChange={(event) =>
                    setDescriptionLength(codePointLength(event.target.value))
                  }
                />
                <p id={`${id}-description-help`} className="composer-help">
                  Optional. What do you want to learn from it?
                </p>
              </Field>

              <div className="composer-bar">
                {error && (
                  <Notice
                    title={errorTitle}
                    detail={error}
                    className="basis-full"
                  />
                )}
                {barStart}
                <div className="composer-bar-actions">
                  {cancel}
                  <Button
                    type="submit"
                    disabled={pending}
                    className="composer-submit"
                  >
                    {pending && <Spinner data-icon="inline-start" />}
                    {pending ? pendingLabel : submitLabel}
                  </Button>
                </div>
              </div>
            </Form>
          </div>
          {footnote && <p className="composer-footnote">{footnote}</p>}
        </div>
      </main>
    </div>
  );
}

export function VisibilitySwitch({
  value,
  onChange,
}: {
  value: ProjectVisibility;
  onChange: (value: ProjectVisibility) => void;
}) {
  return (
    <fieldset className="composer-seg">
      <legend className="sr-only">Visibility</legend>
      {VISIBILITY_OPTIONS.map(({ value: optionValue, label, Icon }) => (
        <label key={optionValue} className="composer-seg-option">
          <input
            type="radio"
            name="visibility"
            value={optionValue}
            checked={value === optionValue}
            onChange={() => onChange(optionValue)}
            className="composer-seg-radio"
          />
          <Icon aria-hidden="true" className="size-3.5 shrink-0" />
          <span>{label}</span>
        </label>
      ))}
    </fieldset>
  );
}

export function visibilityDetail(value: ProjectVisibility) {
  return (
    VISIBILITY_OPTIONS.find((option) => option.value === value)?.detail ?? ""
  );
}
