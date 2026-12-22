import { useEffect, useState } from "react";
import { useFetcher } from "react-router";
import Notice from "~/components/notice";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "~/components/ui/dialog";
import { Spinner } from "~/components/ui/spinner";
import { pinProjects } from "~/features/projects/api/project-service";
import type { ProjectDTO } from "~/features/projects/model/ProjectDTO";
import { HttpError } from "~/shared/api/api-fetch";

const MOST_PINNED = 3;

export const PIN_PROJECTS = "pin-projects";

type PinResult = { pinned: true } | { pinError: string };

export async function savePinnedProjects(form: FormData): Promise<PinResult> {
  try {
    await pinProjects(form.getAll("projectId").map(Number));
    return { pinned: true };
  } catch (error) {
    return {
      pinError:
        error instanceof HttpError && error.status === 404
          ? "One of these projects is no longer public. Choose again."
          : "Something went wrong. Try again in a moment.",
    };
  }
}

// Chooses the projects shown first on a profile. They appear in the order they are chosen.
export default function PinProjectsDialog({
  projects,
  pinned,
}: Readonly<{ projects: ProjectDTO[]; pinned: ProjectDTO[] }>) {
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" />}>
        Choose projects
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>Pinned projects</DialogTitle>
        <PinForm
          projects={projects}
          pinned={pinned}
          onClose={() => setOpen(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

function PinForm({
  projects,
  pinned,
  onClose,
}: Readonly<{
  projects: ProjectDTO[];
  pinned: ProjectDTO[];
  onClose: () => void;
}>) {
  const fetcher = useFetcher<PinResult>();
  const [ids, setIds] = useState(() => pinned.map(({ id }) => id));
  // One of them may have been deleted or made private in another tab.
  const chosen = ids.filter((id) => projects.some((own) => own.id === id));
  // The pinned ones open the list, where an old one could be far down.
  const listed = [
    ...pinned.filter(({ id }) => projects.some((own) => own.id === id)),
    ...projects.filter(({ id }) => !pinned.some((own) => own.id === id)),
  ];
  const pending = fetcher.state !== "idle";
  const result = pending ? undefined : fetcher.data;
  const saved = result !== undefined && "pinned" in result;

  useEffect(() => {
    if (saved) onClose();
  }, [saved, onClose]);

  return (
    <fetcher.Form method="post" className="flex flex-col gap-5 pt-1.5">
      <input type="hidden" name="intent" value={PIN_PROJECTS} />
      {chosen.map((id) => (
        <input key={id} type="hidden" name="projectId" value={id} />
      ))}
      <p className="type-body text-muted-foreground">
        Up to three, in the order you choose them. Only public projects can be
        pinned.
      </p>
      {result && "pinError" in result && (
        <Notice title="Could not save the changes" detail={result.pinError} />
      )}
      <ul
        aria-label="Your public projects"
        className="-mx-2 max-h-[min(24rem,50svh)] overflow-y-auto overscroll-contain"
      >
        {listed.map((project) => {
          const position = chosen.indexOf(project.id) + 1;
          const full = position === 0 && chosen.length === MOST_PINNED;
          return (
            <li key={project.id}>
              <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2 has-focus-visible:ring-3 has-focus-visible:ring-ring/50 has-focus-visible:ring-inset has-disabled:cursor-default has-disabled:opacity-50 pointer-fine:not-has-disabled:hover:bg-accent">
                <input
                  type="checkbox"
                  className="peer sr-only"
                  checked={position > 0}
                  disabled={full || pending}
                  onChange={() =>
                    setIds(
                      position > 0
                        ? chosen.filter((id) => id !== project.id)
                        : [...chosen, project.id],
                    )
                  }
                />
                <span
                  aria-hidden="true"
                  className="grid size-5 shrink-0 place-items-center rounded-sm border border-input text-xs font-semibold tabular-nums peer-checked:border-primary peer-checked:bg-primary peer-checked:text-primary-foreground"
                >
                  {position || null}
                </span>
                <span className="min-w-0 truncate type-body">
                  {project.name}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="submit"
          size="lg"
          disabled={pending}
          className="h-11 px-4 sm:h-10"
        >
          {pending && <Spinner data-icon="inline-start" />}
          {pending ? "Saving…" : "Save"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="lg"
          disabled={pending}
          onClick={onClose}
          className="h-11 px-4 sm:h-10"
        >
          Cancel
        </Button>
        <span
          role="status"
          className="ml-auto type-small text-muted-foreground tabular-nums"
        >
          {chosen.length} of {MOST_PINNED} chosen
        </span>
      </div>
    </fetcher.Form>
  );
}
