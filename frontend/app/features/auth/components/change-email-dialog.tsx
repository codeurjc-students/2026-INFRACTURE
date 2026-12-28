import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { useFetcher } from "react-router";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "~/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "~/components/ui/field";
import { Input } from "~/components/ui/input";
import { Spinner } from "~/components/ui/spinner";
import type { AccountFormResult } from "../account-action";
import type { UserDTO } from "../model/UserDTO";
import { FormResult } from "./account-form";
import PasswordInput from "./password-input";
import "./change-email-dialog.css";

function hasPlausibleEmailShape(value: string): boolean {
  if (/\s/.test(value)) {
    return false;
  }
  const at = value.indexOf("@");
  if (at <= 0 || at !== value.lastIndexOf("@")) {
    return false;
  }
  const dot = value.indexOf(".", at + 2);
  return dot > at + 1 && dot < value.length - 1;
}

type RouteState = "idle" | "ready" | "same" | "error";

function deriveRouteState(
  currentEmail: string,
  draftEmail: string,
  hasError: boolean,
): RouteState {
  if (hasError) {
    return "error";
  }
  const trimmed = draftEmail.trim();
  if (!trimmed) {
    return "idle";
  }
  if (trimmed.toLowerCase() === currentEmail.toLowerCase()) {
    return "same";
  }
  return hasPlausibleEmailShape(trimmed) ? "ready" : "idle";
}

function targetLabel(state: RouteState): string {
  switch (state) {
    case "ready":
      return "Pending code";
    case "same":
      return "Same address";
    case "error":
      return "Not sent";
    default:
      return "New address";
  }
}

function targetIndicatorTone(
  state: RouteState,
): "recovering" | "degraded" | "failed" | "idle" {
  switch (state) {
    case "ready":
      return "recovering";
    case "same":
      return "degraded";
    case "error":
      return "failed";
    default:
      return "idle";
  }
}

// Opens from the Email row in Settings and keeps the row calm. Clicking outside does not dismiss it so
// typed credentials are not lost by accident.
export default function ChangeEmailDialog({
  user,
  onOpened,
}: Readonly<{ user: UserDTO; onOpened?: () => void }>) {
  const [open, setOpen] = useState(false);
  const [newEmail, setNewEmail] = useState("");
  const [dismissedResult, setDismissedResult] = useState<AccountFormResult>();

  const fetcher = useFetcher<AccountFormResult>();
  const formRef = useRef<HTMLFormElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);

  const pending = fetcher.state !== "idle";
  const result = pending ? undefined : fetcher.data;
  const activeError =
    result && result !== dismissedResult && "error" in result
      ? result
      : undefined;

  const routeState = deriveRouteState(
    user.email,
    newEmail,
    activeError !== undefined,
  );

  // Clear the password before paint on error and move focus to the alert.
  const handleFailure = useEffectEvent(() => {
    formRef.current
      ?.querySelectorAll<HTMLInputElement>("input[name$='Password']")
      .forEach((input) => {
        input.value = "";
      });
    errorRef.current?.focus();
  });

  useLayoutEffect(() => {
    if (activeError) {
      handleFailure();
    }
  }, [activeError]);

  return (
    <Dialog
      open={open}
      disablePointerDismissal
      onOpenChange={(next) => {
        if (!next && pending) {
          return;
        }
        setOpen(next);
        if (next) {
          setNewEmail("");
          setDismissedResult(fetcher.data);
          onOpened?.();
        }
      }}
    >
      <DialogTrigger
        render={
          <Button
            variant="outline"
            size="lg"
            aria-label="Change email"
            className="h-11 px-4 sm:h-10"
          />
        }
      >
        Change
      </DialogTrigger>

      <DialogContent className="overflow-clip p-0 sm:max-w-[32rem] sm:p-0">
        <div className="email-dialog-stage">
          <div className="email-dialog-header">
            <DialogTitle className="email-dialog-title">
              Change email
            </DialogTitle>
            <div className="email-dialog-steps" aria-hidden="true">
              <span className="email-dialog-step" data-current="true">
                <span className="email-dialog-step-dot" />
                <span>New address</span>
              </span>
              <span className="email-dialog-step-rail" />
              <span className="email-dialog-step" data-current="false">
                <span className="email-dialog-step-dot" />
                <span>6-digit code</span>
              </span>
            </div>
          </div>

          <div className="email-route" aria-hidden="true">
            <div className="email-socket" data-role="current">
              <span className="email-socket-meta">
                <span
                  className="email-socket-indicator"
                  data-tone={user.emailVerified ? "healthy" : "degraded"}
                />
                <span>Current</span>
              </span>
              <span className="email-socket-value" title={user.email}>
                {user.email}
              </span>
            </div>

            <div className="email-wire" data-state={routeState}>
              <svg
                className="email-wire-horizontal"
                width="44"
                height="20"
                viewBox="0 0 44 20"
                fill="none"
              >
                <line
                  x1="2"
                  y1="10"
                  x2="37"
                  y2="10"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeDasharray={routeState === "ready" ? undefined : "3 3"}
                  strokeOpacity={routeState === "ready" ? 0.35 : 0.7}
                />
                <line
                  className="email-wire-pulse"
                  x1="2"
                  y1="10"
                  x2="37"
                  y2="10"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeDasharray="6 12"
                />
                <circle cx="2.5" cy="10" r="2" fill="currentColor" />
                <path
                  d="M34 6.5L39.5 10L34 13.5"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>

              <svg
                className="email-wire-vertical"
                width="20"
                height="26"
                viewBox="0 0 20 26"
                fill="none"
              >
                <line
                  x1="10"
                  y1="2"
                  x2="10"
                  y2="21"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeDasharray={routeState === "ready" ? undefined : "3 3"}
                  strokeOpacity={routeState === "ready" ? 0.35 : 0.7}
                />
                <line
                  className="email-wire-pulse"
                  x1="10"
                  y1="2"
                  x2="10"
                  y2="21"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeDasharray="6 12"
                />
                <circle cx="10" cy="2.5" r="2" fill="currentColor" />
                <path
                  d="M6.5 17.5L10 23L13.5 17.5"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>

            <div
              className="email-socket"
              data-role="target"
              data-state={routeState}
            >
              <span className="email-socket-meta">
                <span
                  className="email-socket-indicator"
                  data-tone={targetIndicatorTone(routeState)}
                />
                <span>{targetLabel(routeState)}</span>
              </span>
              <span
                className="email-socket-value"
                title={newEmail.trim() || undefined}
              >
                {newEmail.trim() || "new@address"}
              </span>
            </div>
          </div>
        </div>

        <div className="email-dialog-body">
          <fetcher.Form
            ref={formRef}
            method="post"
            noValidate
            onInput={() => {
              if (activeError) {
                setDismissedResult(result);
              }
            }}
          >
            <input type="hidden" name="intent" value="email-change" />
            <FieldGroup className="gap-4">
              {activeError && (
                <FormResult
                  ref={errorRef}
                  result={activeError}
                  errorTitle="Could not start email change"
                />
              )}
              <Field>
                <FieldLabel htmlFor="account-email">New email</FieldLabel>
                <Input
                  id="account-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  maxLength={254}
                  placeholder="you@example.com"
                  value={newEmail}
                  onChange={(event) => setNewEmail(event.target.value)}
                  autoFocus
                  required
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="account-email-password">
                  Current password
                </FieldLabel>
                <PasswordInput
                  id="account-email-password"
                  name="currentPassword"
                  autoComplete="current-password"
                  required
                />
              </Field>
              <div className="email-dialog-footer">
                <p className="email-dialog-note">
                  Your current email stays active until you confirm the 6-digit
                  code.
                </p>
                <div className="email-dialog-actions">
                  <Button
                    type="button"
                    variant="ghost"
                    size="lg"
                    disabled={pending}
                    onClick={() => setOpen(false)}
                    className="h-10 px-3.5"
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    size="lg"
                    disabled={pending}
                    className="email-dialog-submit h-10 px-4"
                  >
                    {pending && <Spinner data-icon="inline-start" />}
                    {pending ? "Sending…" : "Continue"}
                  </Button>
                </div>
              </div>
            </FieldGroup>
          </fetcher.Form>
        </div>
      </DialogContent>
    </Dialog>
  );
}
