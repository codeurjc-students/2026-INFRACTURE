import { CircleAlertIcon, CircleCheckIcon } from "lucide-react";
import {
  useEffectEvent,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type Ref,
} from "react";
import { useFetcher } from "react-router";
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { FieldGroup } from "~/components/ui/field";
import { Spinner } from "~/components/ui/spinner";
import type { AccountFormResult } from "../account-action";

// The outcome of a save. It takes the focus, so keyboard and screen reader users hear it.
export function FormResult({
  ref,
  result,
  savedMessage,
  errorTitle = "Could not save the changes",
}: {
  ref: Ref<HTMLDivElement>;
  result: AccountFormResult;
  savedMessage?: string;
  errorTitle?: string;
}) {
  return "error" in result ? (
    <Alert
      ref={ref}
      tabIndex={-1}
      variant="destructive"
      className="enter-soft scroll-mt-20"
    >
      <CircleAlertIcon />
      <AlertTitle>{errorTitle}</AlertTitle>
      <AlertDescription>{result.error}</AlertDescription>
    </Alert>
  ) : (
    <Alert
      ref={ref}
      tabIndex={-1}
      role="status"
      className="enter-soft scroll-mt-20"
    >
      <CircleCheckIcon className="text-healthy-text" />
      <AlertTitle>{savedMessage}</AlertTitle>
    </Alert>
  );
}

type AccountFormProps = {
  intent: "profile" | "email-change" | "password" | "delete-account";
  submitLabel: string;
  pendingLabel: string;
  errorTitle?: string;
  destructive?: boolean;
  onSaved?: () => void;
  onCancel: () => void;
  children: ReactNode;
};

// A form that is only on screen while something is being changed. It closes when it is saved or cancelled.
export default function AccountForm({
  intent,
  submitLabel,
  pendingLabel,
  errorTitle,
  destructive = false,
  onSaved,
  onCancel,
  children,
}: AccountFormProps) {
  const fetcher = useFetcher<AccountFormResult>();
  const formRef = useRef<HTMLFormElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const pending = fetcher.state !== "idle";
  const result = pending ? undefined : fetcher.data;

  // An error keeps what was typed, except the passwords. Before the paint, so the message never appears
  // next to a password that is still filled in.
  const showResult = useEffectEvent((outcome: AccountFormResult) => {
    if ("saved" in outcome) {
      onSaved?.();
      return;
    }
    formRef.current
      ?.querySelectorAll<HTMLInputElement>("input[name$='Password']")
      .forEach((input) => {
        input.value = "";
      });
    errorRef.current?.focus();
  });

  useLayoutEffect(() => {
    if (result) {
      showResult(result);
    }
  }, [result]);

  return (
    <fetcher.Form
      ref={formRef}
      method="post"
      noValidate
      className="enter-soft"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !pending) {
          event.preventDefault();
          onCancel();
        }
      }}
    >
      <input type="hidden" name="intent" value={intent} />
      <FieldGroup className="gap-5">
        {result && "error" in result && (
          <FormResult ref={errorRef} result={result} errorTitle={errorTitle} />
        )}
        {children}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button
            type="submit"
            variant={destructive ? "destructive" : "default"}
            size="lg"
            disabled={pending}
            className="h-11 px-4 sm:h-10"
          >
            {pending && <Spinner data-icon="inline-start" />}
            {pending ? pendingLabel : submitLabel}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="lg"
            disabled={pending}
            onClick={onCancel}
            className="h-11 px-4 sm:h-10"
          >
            Cancel
          </Button>
        </div>
      </FieldGroup>
    </fetcher.Form>
  );
}
