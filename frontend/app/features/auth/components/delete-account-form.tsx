import { CircleAlertIcon, Trash2Icon } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { useFetcher } from "react-router";
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "~/components/ui/field";
import { Spinner } from "~/components/ui/spinner";
import type { UserDTO } from "../model/UserDTO";
import type { AccountFormResult } from "./account-form";
import PasswordInput from "./password-input";

export default function DeleteAccountForm({ role }: { role: UserDTO["role"] }) {
  const fetcher = useFetcher<AccountFormResult>();
  const titleId = useId();
  const passwordId = useId();
  const [confirming, setConfirming] = useState(false);
  const [dismissed, setDismissed] = useState<AccountFormResult>();
  const restoreFocus = useRef(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const pending = fetcher.state !== "idle";
  const result =
    !pending &&
    fetcher.data &&
    fetcher.data !== dismissed &&
    "error" in fetcher.data
      ? fetcher.data
      : undefined;

  useLayoutEffect(() => {
    if (!result) {
      return;
    }
    const input = formRef.current?.querySelector<HTMLInputElement>(
      "input[name='currentPassword']",
    );
    if (input) {
      input.value = "";
    }
    errorRef.current?.focus();
  }, [result]);

  useLayoutEffect(() => {
    if (!confirming && restoreFocus.current) {
      restoreFocus.current = false;
      triggerRef.current?.focus();
    }
  }, [confirming]);

  function cancel() {
    restoreFocus.current = true;
    setDismissed(fetcher.data);
    setConfirming(false);
  }

  return (
    <section
      aria-labelledby={titleId}
      className="grid gap-x-14 gap-y-6 border-t py-9 md:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]"
    >
      <div className="flex flex-col gap-1">
        <h2 id={titleId} className="type-title">
          Delete account
        </h2>
        <p className="type-body text-muted-foreground">
          {role === "ADMIN"
            ? "The sole administrator account cannot be deleted."
            : "Permanently remove your account, profile photo, projects, scenarios and execution history. Any active experiment will stop immediately."}
        </p>
      </div>
      <div className="flex min-w-0 max-w-xl flex-col gap-5">
        {role !== "ADMIN" &&
          (confirming ? (
            <>
              {result && (
                <Alert
                  ref={errorRef}
                  tabIndex={-1}
                  variant="destructive"
                  className="enter-soft scroll-mt-20"
                >
                  <CircleAlertIcon />
                  <AlertTitle>Could not delete account</AlertTitle>
                  <AlertDescription>{result.error}</AlertDescription>
                </Alert>
              )}
              <fetcher.Form
                ref={formRef}
                method="post"
                noValidate
                onKeyDown={(event) => {
                  if (event.key === "Escape" && !pending) {
                    event.preventDefault();
                    cancel();
                  }
                }}
              >
                <input type="hidden" name="intent" value="delete-account" />
                <FieldGroup className="gap-5">
                  <Field>
                    <FieldLabel htmlFor={passwordId}>
                      Current password
                    </FieldLabel>
                    <PasswordInput
                      id={passwordId}
                      name="currentPassword"
                      autoComplete="current-password"
                      autoFocus
                      required
                    />
                  </Field>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="submit"
                      variant="destructive"
                      size="lg"
                      disabled={pending}
                      className="h-11 px-4 sm:h-10"
                    >
                      {pending && <Spinner data-icon="inline-start" />}
                      {pending ? "Deleting…" : "Confirm deletion"}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="lg"
                      disabled={pending}
                      onClick={cancel}
                      className="h-11 px-4 sm:h-10"
                    >
                      Cancel
                    </Button>
                  </div>
                </FieldGroup>
              </fetcher.Form>
            </>
          ) : (
            <Button
              ref={triggerRef}
              type="button"
              variant="outline"
              size="lg"
              onClick={() => setConfirming(true)}
              className="h-11 w-full px-4 sm:h-10 sm:w-auto sm:self-start"
            >
              <Trash2Icon data-icon="inline-start" />
              Delete account
            </Button>
          ))}
      </div>
    </section>
  );
}
