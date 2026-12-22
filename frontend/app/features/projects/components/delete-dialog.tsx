import { CircleAlertIcon } from "lucide-react";
import { useFetcher } from "react-router";
import { Button } from "~/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "~/components/ui/dialog";
import { Spinner } from "~/components/ui/spinner";

// Asks before a deletion and submits it to the project's action. When it is accepted, what was
// deleted leaves the page and takes this dialog with it.
export default function DeleteDialog({
  open,
  onOpenChange,
  name,
  warning,
  action,
  fields,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  name: string;
  warning: string;
  action: string;
  fields: Record<string, string>;
}) {
  const fetcher = useFetcher<{ deletionError: string }>();
  const deleting = fetcher.state !== "idle";

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!deleting) onOpenChange(next);
      }}
    >
      <DialogContent className="flex flex-col gap-4">
        <DialogTitle className="[overflow-wrap:anywhere]">
          Delete {name}?
        </DialogTitle>
        <p className="type-body text-muted-foreground">{warning}</p>
        {fetcher.data && !deleting && (
          <p role="alert" className="flex gap-1.5 type-small text-destructive">
            <CircleAlertIcon
              aria-hidden="true"
              className="mt-0.5 size-3.5 shrink-0"
            />
            {fetcher.data.deletionError}
          </p>
        )}
        <div className="flex flex-wrap gap-2 pt-1">
          <Button
            type="button"
            variant="destructive"
            disabled={deleting}
            onClick={() =>
              void fetcher.submit(fields, { method: "post", action })
            }
            className="px-4"
          >
            {deleting && <Spinner data-icon="inline-start" />}
            {deleting ? "Deleting…" : "Confirm deletion"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={deleting}
            onClick={() => onOpenChange(false)}
            className="px-4 text-muted-foreground"
          >
            Cancel
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
