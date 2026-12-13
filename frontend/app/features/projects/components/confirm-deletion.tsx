import { CircleAlertIcon, Trash2Icon } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useFetcher } from "react-router";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";

// A Delete button that asks first, in place, and then submits these fields to the route action.
export default function ConfirmDeletion({
  name,
  warning,
  fields,
}: {
  name: string;
  warning: string;
  fields: Record<string, string>;
}) {
  const fetcher = useFetcher<{ deletionError: string }>();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const warningId = useId();
  const deleting = fetcher.state !== "idle";

  function cancel() {
    setOpen(false);
    trigger.current?.focus();
  }

  return (
    <>
      <Button
        ref={trigger}
        type="button"
        variant="outline"
        size="sm"
        className="h-7 px-2.5 text-xs"
        aria-label={`Delete ${name}`}
        aria-expanded={open}
        disabled={deleting}
        onClick={() => setOpen(true)}
      >
        <Trash2Icon data-icon="inline-start" />
        Delete
      </Button>
      {open && (
        <div
          role="group"
          aria-label={`Confirm deletion of ${name}`}
          aria-describedby={warningId}
          className="flex w-full flex-wrap items-center gap-x-3 gap-y-2"
          onKeyDown={(event) => {
            if (event.key === "Escape" && !deleting) cancel();
          }}
        >
          <p
            id={warningId}
            className="max-w-[60ch] type-small text-foreground"
          >
            {warning}
          </p>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={deleting}
              onClick={() => void fetcher.submit(fields, { method: "post" })}
            >
              {deleting && <Spinner data-icon="inline-start" />}
              {deleting ? "Deleting…" : "Confirm deletion"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              autoFocus
              disabled={deleting}
              onClick={cancel}
            >
              Cancel
            </Button>
          </div>
          {fetcher.data && !deleting && (
            <p
              role="alert"
              className="flex w-full items-start gap-1.5 type-small text-destructive"
            >
              <CircleAlertIcon
                aria-hidden="true"
                className="mt-0.5 size-3.5 shrink-0"
              />
              {fetcher.data.deletionError}
            </p>
          )}
        </div>
      )}
    </>
  );
}
