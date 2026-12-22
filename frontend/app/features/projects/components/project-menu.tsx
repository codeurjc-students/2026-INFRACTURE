import { cn } from "cn";
import { useEffect, useState } from "react";
import { useFetcher } from "react-router";
import { Button } from "~/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "~/components/ui/dialog";
import { Menu, menuItem, MenuPopup, MoreTrigger } from "~/components/ui/menu";
import type { DetailsFormResult } from "../details-form-data";
import type { ProjectDTO } from "../model/ProjectDTO";
import DeleteDialog from "./delete-dialog";
import DetailsForm from "./details-form";

// What the owner can do with a project, from the list and from its page.
export default function ProjectMenu({
  project,
  className,
}: {
  project: ProjectDTO;
  className?: string;
}) {
  const [dialog, setDialog] = useState<"edit" | "delete" | null>(null);
  const close = (open: boolean) => {
    if (!open) setDialog(null);
  };

  return (
    <>
      <Menu.Root>
        <MoreTrigger
          label={`More options for ${project.name}`}
          className={className}
        />
        <MenuPopup>
          <Menu.Item className={menuItem} onClick={() => setDialog("edit")}>
            Edit name and description
          </Menu.Item>
          <Menu.Item
            className={cn(menuItem, "text-destructive")}
            onClick={() => setDialog("delete")}
          >
            Delete project…
          </Menu.Item>
        </MenuPopup>
      </Menu.Root>
      <Dialog open={dialog === "edit"} onOpenChange={close}>
        <DialogContent className="flex flex-col gap-5">
          <DialogTitle>Edit project</DialogTitle>
          <EditProject project={project} onClose={() => setDialog(null)} />
        </DialogContent>
      </Dialog>
      <DeleteDialog
        open={dialog === "delete"}
        onOpenChange={close}
        name={project.name}
        warning="All its scenarios and their run history are lost for good, and its experiment stops if one is running."
        action={`/projects/${project.id}`}
        fields={{ intent: "delete-project" }}
      />
    </>
  );
}

function EditProject({
  project,
  onClose,
}: {
  project: ProjectDTO;
  onClose: () => void;
}) {
  const fetcher = useFetcher<DetailsFormResult | { saved: true }>();
  const result = fetcher.data;
  const saved = result !== undefined && "saved" in result;

  useEffect(() => {
    if (saved) onClose();
  }, [saved, onClose]);

  return (
    <fetcher.Form method="post" action={`/projects/${project.id}`} noValidate>
      <DetailsForm
        compact
        {...(result && !("saved" in result) ? result : {})}
        defaultName={project.name}
        defaultDescription={project.description ?? ""}
        namePlaceholder="Cache lab"
        errorTitle="Could not save the changes"
        submitLabel="Save changes"
        pendingLabel="Saving…"
        pending={fetcher.state !== "idle"}
        cancel={
          <Button
            type="button"
            variant="ghost"
            onClick={onClose}
            className="px-4 text-muted-foreground"
          >
            Cancel
          </Button>
        }
      />
    </fetcher.Form>
  );
}
