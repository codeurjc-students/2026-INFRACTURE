import { CircleAlertIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useLocation, useNavigate, useRevalidator } from "react-router";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import type {
  AdminActiveExecutionDTO,
  PendingAccountDeletionDTO,
} from "~/features/admin/model/AdminUserDTO";
import { HttpError } from "~/shared/api/api-fetch";
import {
  deleteAdminUser,
  getAdminUserDeletions,
} from "../api/admin-user-service";

const POLL_MS = 2000;
const DISPLAYED_ERROR_STATUSES = [400, 403, 409, 503];

export type RequestedAccountDeletion = Pick<
  PendingAccountDeletionDTO,
  "id" | "username" | "displayName"
>;

function ensureSentence(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

function describeExecutionProgress(execution: AdminActiveExecutionDTO): string {
  if (execution.cleanupFailures > 0) {
    return `cleanup failed (attempt ${execution.cleanupFailures}): ${ensureSentence(execution.cleanupError ?? "Cleanup error")} Retrying automatically…`;
  }
  switch (execution.phase) {
    case "RESERVED":
      return "stopping active execution (reserved)…";
    case "STARTING":
      return "cancelling active execution startup…";
    case "RUNNING":
      return "stopping active execution…";
    case "STOPPING":
      return "removing active execution containers…";
    default:
      return "stopping active execution…";
  }
}

function describeProgress(item: PendingAccountDeletionDTO): string {
  if (item.activeExecution !== null) {
    return `Deleting @${item.username} — ${describeExecutionProgress(item.activeExecution)}`;
  }
  if (item.remainingProjects > 0) {
    const noun = item.remainingProjects === 1 ? "project" : "projects";
    return `Deleting @${item.username} — removing ${item.remainingProjects} ${noun}, scenarios and history…`;
  }
  return `Deleting @${item.username} — removing profile and account…`;
}

function describeBlockedError(item: PendingAccountDeletionDTO): string {
  if (item.activeExecution?.cleanupRetryNeeded) {
    return `@${item.username} is not deleted yet — active execution cleanup failed after ${item.activeExecution.cleanupFailures} attempts: ${ensureSentence(item.error ?? "Cleanup could not finish")}`;
  }
  return `@${item.username} is not deleted yet: ${ensureSentence(item.error ?? "Deletion could not finish")}`;
}

// Account deletions accepted by the server and still reconciling across Docker, RustFS and PostgreSQL.
export default function PendingAccountDeletions({
  deletions,
  requestedDeletion = null,
}: {
  deletions: PendingAccountDeletionDTO[];
  requestedDeletion?: RequestedAccountDeletion | null;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const { revalidate } = useRevalidator();

  const [loaded, setLoaded] = useState(deletions);
  const [prevRequested, setPrevRequested] = useState(requestedDeletion);
  const [pending, setPending] = useState(deletions);
  const [finished, setFinished] = useState<string[]>([]);
  const [retryingId, setRetryingId] = useState<number | null>(null);
  const [retryError, setRetryError] = useState<string | null>(null);

  let currentPending = pending;
  if (requestedDeletion && requestedDeletion !== prevRequested) {
    setPrevRequested(requestedDeletion);
    if (!currentPending.some((item) => item.id === requestedDeletion.id)) {
      currentPending = [
        ...currentPending,
        {
          ...requestedDeletion,
          requestedAt: new Date().toISOString(),
          remainingProjects: 0,
          error: null,
          activeExecution: null,
        },
      ];
      setPending(currentPending);
      setRetryError(null);
    }
  }

  function applyNext(
    base: PendingAccountDeletionDTO[],
    next: PendingAccountDeletionDTO[],
  ) {
    const gone = base.filter(
      (item) => !next.some((other) => other.id === item.id),
    );
    if (gone.length > 0) {
      setFinished(gone.map((item) => `@${item.username}`));
    }
    setPending(next);
    setRetryError(null);
  }

  if (deletions !== loaded) {
    setLoaded(deletions);
    applyNext(currentPending, deletions);
  }

  useEffect(() => {
    if (pending.length === 0) {
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const next = await getAdminUserDeletions();
        if (!cancelled) {
          applyNext(pending, next);
        }
      } catch (error) {
        if (cancelled) {
          return;
        }
        if (error instanceof HttpError && error.status === 401) {
          const redirectTo = `${location.pathname}${location.search}`;
          void navigate(`/login?${new URLSearchParams({ redirectTo })}`);
          return;
        }
        if (error instanceof HttpError && error.status < 500) {
          void revalidate();
          return;
        }
        setPending([...pending]);
      }
    }, POLL_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  });

  async function handleRetry(item: PendingAccountDeletionDTO) {
    if (retryingId !== null) {
      return;
    }
    setRetryingId(item.id);
    setRetryError(null);
    try {
      await deleteAdminUser(item.id);
      const next = await getAdminUserDeletions();
      applyNext(pending, next);
    } catch (error) {
      if (error instanceof HttpError && error.status === 401) {
        const redirectTo = `${location.pathname}${location.search}`;
        void navigate(`/login?${new URLSearchParams({ redirectTo })}`);
        return;
      }
      if (error instanceof HttpError && error.status === 404) {
        // Already finished between rendering the error and clicking Retry.
        setFinished([`@${item.username}`]);
        setPending((current) => current.filter((entry) => entry.id !== item.id));
        setRetryError(null);
        return;
      }
      const message =
        error instanceof HttpError &&
        DISPLAYED_ERROR_STATUSES.includes(error.status)
          ? error.message
          : "Could not retry account deletion. Try again in a moment.";
      setRetryError(message);
    } finally {
      setRetryingId(null);
    }
  }

  // Always mounted: a live region that appears with its text may not be announced.
  return (
    <div aria-live="polite" className="mb-4 empty:mb-0">
      {pending.map((item) => (
        <div
          key={item.id}
          className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border bg-card px-4 py-3 type-small"
        >
          {item.error === null ? (
            <p className="flex items-center gap-2 text-muted-foreground">
              <Spinner aria-hidden="true" className="size-3.5 shrink-0" />
              <span>{describeProgress(item)}</span>
            </p>
          ) : (
            <>
              <p className="flex items-start gap-1.5 text-destructive [overflow-wrap:anywhere]">
                <CircleAlertIcon
                  aria-hidden="true"
                  className="mt-0.5 size-3.5 shrink-0"
                />
                <span>{describeBlockedError(item)}</span>
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label={`Retry deleting ${item.username}`}
                disabled={retryingId !== null}
                onClick={() => void handleRetry(item)}
              >
                {retryingId === item.id && <Spinner data-icon="inline-start" />}
                Retry
              </Button>
            </>
          )}
        </div>
      ))}
      {retryError && (
        <p className="pb-2 type-small text-destructive">{retryError}</p>
      )}
      {finished.length > 0 && (
        <p className="pb-2 type-small text-muted-foreground">
          {`Deleted ${finished.join(", ")}.`}
        </p>
      )}
    </div>
  );
}
