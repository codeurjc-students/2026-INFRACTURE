import {
  CheckIcon,
  CircleAlertIcon,
  PencilIcon,
  PowerIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import ComponentIcon, {
  formatComponentType,
} from "~/features/scenario-canvas/components/component-icon";
import { HttpError } from "~/shared/api/api-fetch";
import { updateAdminComponentTemplate } from "../api/admin-catalogue-service";
import type { AdminComponentTemplateDTO } from "../model/AdminComponentTemplateDTO";

const DISPLAYED_ERROR_STATUSES = [400, 403, 404, 503];
const MAX_NAME_LENGTH = 30;
const SAVED_FEEDBACK_MS = 3000;

type AdminTemplateRowProps = {
  initialTemplate: AdminComponentTemplateDTO;
};

type RowFeedback =
  | { kind: "saved"; message: string }
  | { kind: "error"; message: string }
  | null;

function formatParameters(parameters: Record<string, number>): string {
  const entries = Object.entries(parameters);
  if (entries.length === 0) {
    return "No parameters";
  }
  return entries.map(([name, value]) => `${name}=${value}`).join(", ");
}

export default function AdminTemplateRow({
  initialTemplate,
}: AdminTemplateRowProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const hintId = useId();
  const feedbackId = useId();

  const [template, setTemplate] = useState(initialTemplate);
  const [prevInitial, setPrevInitial] = useState(initialTemplate);
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState(initialTemplate.name);
  const [pendingAction, setPendingAction] = useState<"name" | "enabled" | null>(
    null,
  );
  const [feedback, setFeedback] = useState<RowFeedback>(null);

  if (initialTemplate !== prevInitial) {
    setPrevInitial(initialTemplate);
    setTemplate(initialTemplate);
    if (!editingName) {
      setDraftName(initialTemplate.name);
    }
  }

  const nameButtonRef = useRef<HTMLButtonElement>(null);
  const returnFocusToNameRef = useRef(false);

  useEffect(() => {
    if (!editingName && returnFocusToNameRef.current) {
      returnFocusToNameRef.current = false;
      nameButtonRef.current?.focus();
    }
  }, [editingName]);

  useEffect(() => {
    if (feedback?.kind !== "saved") {
      return;
    }
    const timer = setTimeout(() => setFeedback(null), SAVED_FEEDBACK_MS);
    return () => clearTimeout(timer);
  }, [feedback]);

  const pending = pendingAction !== null;
  const nameError = editingName && feedback?.kind === "error";

  function errorMessage(error: unknown, fallback: string) {
    if (
      error instanceof HttpError &&
      DISPLAYED_ERROR_STATUSES.includes(error.status)
    ) {
      return error.message;
    }
    return fallback;
  }

  function handleUnauthorized(error: unknown) {
    if (error instanceof HttpError && error.status === 401) {
      const redirectTo = `${location.pathname}${location.search}`;
      void navigate(`/login?${new URLSearchParams({ redirectTo })}`);
      return true;
    }
    return false;
  }

  function startEditingName() {
    setDraftName(template.name);
    setEditingName(true);
    setFeedback(null);
  }

  function cancelEditingName() {
    setEditingName(false);
    setDraftName(template.name);
    setFeedback(null);
    returnFocusToNameRef.current = true;
  }

  async function handleSaveName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) {
      return;
    }
    const normalized = draftName.trim().normalize("NFC");
    if (!normalized) {
      setFeedback({ kind: "error", message: "Template name is required." });
      return;
    }
    if (Array.from(normalized).length > MAX_NAME_LENGTH) {
      setFeedback({
        kind: "error",
        message: `Template name must contain at most ${MAX_NAME_LENGTH} characters.`,
      });
      return;
    }
    setPendingAction("name");
    setFeedback(null);
    try {
      const updated = await updateAdminComponentTemplate(template.key, {
        name: normalized,
      });
      setTemplate(updated);
      setDraftName(updated.name);
      setEditingName(false);
      setFeedback({ kind: "saved", message: "Name saved." });
      returnFocusToNameRef.current = true;
    } catch (error) {
      if (handleUnauthorized(error)) {
        return;
      }
      setFeedback({
        kind: "error",
        message: errorMessage(
          error,
          "Could not save template name. Try again in a moment.",
        ),
      });
    } finally {
      setPendingAction(null);
    }
  }

  async function handleToggleEnabled() {
    if (pending) {
      return;
    }
    const nextEnabled = !template.enabled;
    setPendingAction("enabled");
    setFeedback(null);
    try {
      const updated = await updateAdminComponentTemplate(template.key, {
        enabled: nextEnabled,
      });
      setTemplate(updated);
      setFeedback({
        kind: "saved",
        message: updated.enabled
          ? "Enabled in catalogue."
          : "Disabled in catalogue.",
      });
    } catch (error) {
      if (handleUnauthorized(error)) {
        return;
      }
      setFeedback({
        kind: "error",
        message: errorMessage(
          error,
          nextEnabled
            ? "Could not enable template. Try again in a moment."
            : "Could not disable template. Try again in a moment.",
        ),
      });
    } finally {
      setPendingAction(null);
    }
  }

  return (
    <article
      aria-label={`Template ${template.key}`}
      className="flex flex-col gap-2.5 px-4 py-3.5 sm:px-5"
    >
      <div className="grid grid-cols-1 items-center gap-x-4 gap-y-2 md:grid-cols-[minmax(0,1.2fr)_10rem_minmax(0,1.1fr)_9.5rem]">
        <div className="flex min-w-0 items-center gap-3">
          <ComponentIcon type={template.type} className="size-9 rounded-lg" />
          <div className="min-w-0 flex-1">
            {editingName ? (
              <form
                onSubmit={handleSaveName}
                noValidate
                className="-mx-1.5 flex min-w-0 items-center gap-0.5"
              >
                <input
                  name="name"
                  type="text"
                  aria-label="Template name"
                  aria-describedby={nameError ? feedbackId : hintId}
                  aria-invalid={nameError || undefined}
                  aria-busy={pendingAction === "name" || undefined}
                  required
                  autoFocus
                  autoComplete="off"
                  spellCheck={false}
                  readOnly={pending}
                  value={draftName}
                  onFocus={(event) => event.currentTarget.select()}
                  onChange={(event) => setDraftName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape" && !pending) {
                      event.preventDefault();
                      cancelEditingName();
                    }
                  }}
                  className="h-5 w-full max-w-64 min-w-0 rounded-none bg-transparent px-1.5 type-body font-medium text-foreground shadow-[inset_0_-1px_0_var(--color-border)] outline-none transition-shadow focus:shadow-[inset_0_-1.5px_0_var(--color-foreground)] aria-invalid:shadow-[inset_0_-1.5px_0_var(--color-destructive)] read-only:text-muted-foreground"
                />
                <span id={hintId} className="sr-only">
                  Press Enter to save or Escape to cancel.
                </span>
                <Button
                  type="submit"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={
                    pendingAction === "name" ? "Saving…" : "Save name"
                  }
                  title="Save (Enter)"
                  disabled={pending}
                  className="-my-1 size-7 text-foreground"
                >
                  {pendingAction === "name" ? <Spinner /> : <CheckIcon />}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Cancel"
                  title="Cancel (Esc)"
                  disabled={pending}
                  onClick={cancelEditingName}
                  className="-my-1 size-7 text-muted-foreground"
                >
                  <XIcon />
                </Button>
              </form>
            ) : (
              <div className="group/name relative -mx-1.5 flex w-fit max-w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 transition-colors has-[:enabled]:hover:bg-muted has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50">
                <h2 className="truncate type-body font-medium text-foreground">
                  {template.name}
                </h2>
                <button
                  ref={nameButtonRef}
                  type="button"
                  aria-label={`Edit name of ${template.name}`}
                  title="Edit template name"
                  disabled={pending}
                  onClick={startEditingName}
                  className="grid shrink-0 place-items-center text-muted-foreground opacity-40 outline-none transition-opacity duration-150 group-hover/name:opacity-100 focus-visible:opacity-100 enabled:cursor-pointer after:absolute after:inset-0 after:rounded-md disabled:invisible [@media(hover:none)]:opacity-100"
                >
                  <PencilIcon aria-hidden="true" className="size-3.5" />
                </button>
              </div>
            )}

            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
              <p className="truncate font-mono type-small text-muted-foreground">
                {template.key}
              </p>
              <span
                role="status"
                className="shrink-0 type-caption text-healthy-text empty:hidden"
              >
                {feedback?.kind === "saved" ? feedback.message : null}
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pl-12 type-small md:pl-0">
          <span className="font-medium text-foreground">
            {formatComponentType(template.type)}
          </span>
          <span aria-hidden="true" className="text-muted-foreground/50">
            ·
          </span>
          <span
            className={
              template.enabled ? "text-muted-foreground" : "text-destructive"
            }
          >
            {template.enabled ? "Enabled" : "Disabled"}
          </span>
        </div>

        <div className="min-w-0 pl-12 md:pl-0">
          <p className="truncate font-mono type-small text-foreground">
            {template.initialConfiguration.profile}
          </p>
          <p className="truncate font-mono type-caption text-muted-foreground">
            {formatParameters(template.initialConfiguration.parameters)}
          </p>
        </div>

        <div className="pl-12 md:justify-self-end md:pl-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={`${template.enabled ? "Disable" : "Enable"} ${template.name}`}
            disabled={pending || editingName}
            onClick={() => void handleToggleEnabled()}
          >
            {pendingAction === "enabled" ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <PowerIcon data-icon="inline-start" className="size-3.5" />
            )}
            {template.enabled ? "Disable" : "Enable"}
          </Button>
        </div>
      </div>

      {feedback?.kind === "error" && (
        <div
          id={feedbackId}
          role="alert"
          className="enter-soft flex flex-wrap items-center gap-x-3 gap-y-2 pl-12"
        >
          <p className="flex items-start gap-1.5 type-small text-destructive">
            <CircleAlertIcon
              aria-hidden="true"
              className="mt-0.5 size-3.5 shrink-0"
            />
            <span>{feedback.message}</span>
          </p>
        </div>
      )}
    </article>
  );
}
