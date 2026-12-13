import { CircleAlertIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useFetcher, useRevalidator } from "react-router";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { HttpError } from "~/shared/api/api-fetch";
import { getProjectDeletions } from "../api/project-service";
import { getScenarioDeletions } from "../api/scenario-service";
import type { PendingDeletionDTO } from "../model/PendingDeletionDTO";

const POLL_MS = 2000;

// The deletions the server has accepted and not finished: the scenarios of one project or, without a
// projectId, the account's projects. It asks until none is left, also while the backend restarts.
export default function PendingDeletions({
  deletions,
  projectId,
}: {
  deletions: PendingDeletionDTO[];
  projectId?: number;
}) {
  const fetcher = useFetcher<{ deletionError: string }>();
  const { revalidate } = useRevalidator();
  const [loaded, setLoaded] = useState(deletions);
  const [pending, setPending] = useState(deletions);
  const [finished, setFinished] = useState<string[]>([]);

  function show(next: PendingDeletionDTO[]) {
    const gone = pending.filter(
      (item) => !next.some((other) => other.id === item.id),
    );
    if (gone.length > 0) setFinished(gone.map((item) => item.name));
    setPending(next);
  }

  if (deletions !== loaded) {
    setLoaded(deletions);
    show(deletions);
  }

  useEffect(() => {
    if (pending.length === 0) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const next = await (projectId === undefined
          ? getProjectDeletions()
          : getScenarioDeletions(String(projectId)));
        if (!cancelled) show(next);
      } catch (error) {
        if (cancelled) return;
        if (error instanceof HttpError && error.status < 500) {
          // The session ended or the project is gone: the route knows what to show.
          void revalidate();
        } else {
          setPending([...pending]);
        }
      }
    }, POLL_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  });

  // Always mounted: a live region that appears with its text may not be announced.
  return (
    <div aria-live="polite">
      {pending.map((item) => (
        <div
          key={item.id}
          className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border bg-card px-4 py-3 type-small"
        >
          {item.error === null ? (
            <p className="flex items-center gap-2 text-muted-foreground">
              <Spinner aria-hidden="true" className="size-3.5 shrink-0" />
              {`Deleting ${item.name}…`}
            </p>
          ) : (
            <>
              <p className="flex items-start gap-1.5 text-destructive [overflow-wrap:anywhere]">
                <CircleAlertIcon
                  aria-hidden="true"
                  className="mt-0.5 size-3.5 shrink-0"
                />
                {`${item.name} is not deleted yet: ${item.error}`}
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label={`Retry deleting ${item.name}`}
                disabled={fetcher.state !== "idle"}
                onClick={() =>
                  void fetcher.submit(
                    projectId === undefined
                      ? { intent: "delete-project" }
                      : {
                          intent: "delete-scenario",
                          scenarioId: String(item.id),
                        },
                    {
                      method: "post",
                      action: `/projects/${projectId ?? item.id}`,
                    },
                  )
                }
              >
                Retry
              </Button>
            </>
          )}
        </div>
      ))}
      {fetcher.data && fetcher.state === "idle" && (
        <p className="pb-4 type-small text-destructive">
          {fetcher.data.deletionError}
        </p>
      )}
      {finished.length > 0 && (
        <p className="pb-4 type-small text-muted-foreground">
          {`Deleted ${finished.join(", ")}.`}
        </p>
      )}
    </div>
  );
}
