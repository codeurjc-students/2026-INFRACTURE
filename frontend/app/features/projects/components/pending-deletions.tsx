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

export interface PendingDeletionRetryTarget {
  action: string;
  fields: Record<string, string>;
}

// The deletions the server has accepted and not finished: the scenarios of one project or, without a
// projectId, the account's projects (or custom admin endpoints when passed via props). It asks until
// none is left, also while the backend restarts.
export default function PendingDeletions<
  T extends PendingDeletionDTO = PendingDeletionDTO,
>({
  deletions,
  projectId,
  loadDeletions,
  retryTarget,
  formatName,
}: {
  deletions: T[];
  projectId?: number;
  loadDeletions?: () => Promise<T[]>;
  retryTarget?: (item: T) => PendingDeletionRetryTarget;
  formatName?: (item: T) => string;
}) {
  const fetcher = useFetcher<{ deletionError: string }>();
  const { revalidate } = useRevalidator();
  const [loaded, setLoaded] = useState(deletions);
  const [pending, setPending] = useState(deletions);
  const [finished, setFinished] = useState<string[]>([]);
  const labelOf = (item: T) => (formatName ? formatName(item) : item.name);

  function show(next: T[]) {
    const gone = pending.filter(
      (item) => !next.some((other) => other.id === item.id),
    );
    if (gone.length > 0) setFinished(gone.map(labelOf));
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
        const next = loadDeletions
          ? await loadDeletions()
          : ((await (projectId === undefined
              ? getProjectDeletions()
              : getScenarioDeletions(String(projectId)))) as T[]);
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
      {pending.map((item) => {
        const displayName = labelOf(item);
        const retry = retryTarget
          ? retryTarget(item)
          : {
              action: `/projects/${projectId ?? item.id}`,
              fields:
                projectId === undefined
                  ? { intent: "delete-project" }
                  : {
                      intent: "delete-scenario",
                      scenarioId: String(item.id),
                    },
            };
        return (
          <div
            key={item.id}
            className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border bg-card px-4 py-3 type-small"
          >
            {item.error === null ? (
              <p className="flex items-center gap-2 text-muted-foreground">
                <Spinner aria-hidden="true" className="size-3.5 shrink-0" />
                {`Deleting ${displayName}…`}
              </p>
            ) : (
              <>
                <p className="flex items-start gap-1.5 text-destructive [overflow-wrap:anywhere]">
                  <CircleAlertIcon
                    aria-hidden="true"
                    className="mt-0.5 size-3.5 shrink-0"
                  />
                  {`${displayName} is not deleted yet: ${item.error}`}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={`Retry deleting ${displayName}`}
                  disabled={fetcher.state !== "idle"}
                  onClick={() =>
                    void fetcher.submit(retry.fields, {
                      method: "post",
                      action: retry.action,
                    })
                  }
                >
                  Retry
                </Button>
              </>
            )}
          </div>
        );
      })}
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
