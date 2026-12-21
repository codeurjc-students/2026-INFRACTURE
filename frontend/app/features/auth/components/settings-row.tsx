import { CircleCheckIcon } from "lucide-react";
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button } from "~/components/ui/button";

type SettingsRowProps = {
  title: string;
  description: ReactNode;
  // Opens the form. Without a form the row only informs.
  actionLabel?: string;
  actionText?: string;
  savedMessage?: string;
  form?: (row: { saved: () => void; cancel: () => void }) => ReactNode;
};

// One setting: what it is now and a button that opens its form in place. The focus follows: into the form,
// back to the button on cancel and to the message on save.
export default function SettingsRow({
  title,
  description,
  actionLabel,
  actionText = actionLabel,
  savedMessage,
  form,
}: SettingsRowProps) {
  const titleId = useId();
  const [view, setView] = useState<"closed" | "open" | "cancelled" | "saved">(
    "closed",
  );
  const triggerRef = useRef<HTMLButtonElement>(null);
  const savedRef = useRef<HTMLParagraphElement>(null);

  useLayoutEffect(() => {
    if (view === "cancelled") {
      triggerRef.current?.focus();
    } else if (view === "saved") {
      savedRef.current?.focus();
    }
  }, [view]);

  return (
    <section aria-labelledby={titleId} className="border-t py-7">
      <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-4">
        <div className="flex min-w-0 flex-[1_1_10rem] flex-col gap-1">
          <h2 id={titleId} className="type-title">
            {title}
          </h2>
          <p className="max-w-[56ch] type-body text-muted-foreground [overflow-wrap:anywhere]">
            {description}
          </p>
          {view === "saved" && (
            <p
              ref={savedRef}
              role="status"
              tabIndex={-1}
              className="enter-soft flex items-center gap-1.5 pt-1 type-body outline-none"
            >
              <CircleCheckIcon
                aria-hidden="true"
                className="size-4 text-healthy-text"
              />
              {savedMessage}
            </p>
          )}
        </div>
        {form && view !== "open" && (
          <Button
            ref={triggerRef}
            variant="outline"
            size="lg"
            aria-label={actionLabel}
            onClick={() => setView("open")}
            className="h-11 px-4 sm:h-10"
          >
            {actionText}
          </Button>
        )}
      </div>
      {form && view === "open" && (
        <div className="max-w-md pt-6">
          {form({
            saved: () => setView("saved"),
            cancel: () => setView("cancelled"),
          })}
        </div>
      )}
    </section>
  );
}
