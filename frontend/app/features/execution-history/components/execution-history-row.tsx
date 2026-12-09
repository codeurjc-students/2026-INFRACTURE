import { ClockIcon, FilterIcon } from "lucide-react";
import { Link } from "react-router";
import { Button } from "~/components/ui/button";
import { toneText } from "~/features/scenario-canvas/execution-status";
import { StatusIcon } from "~/features/scenario-canvas/components/status-icon";
import {
  executionOutcomeView,
  formatDuration,
  formatTimestamp,
} from "../history-format";
import type { ExecutionSummaryDTO } from "../model/ExecutionSummaryDTO";

export default function ExecutionHistoryRow({
  execution,
  onFilterScenario,
}: Readonly<{
  execution: ExecutionSummaryDTO;
  onFilterScenario?: (scenarioId: number) => void;
}>) {
  const status = executionOutcomeView(execution);
  const detailPath = `/projects/${execution.projectId}/scenarios/${execution.scenarioId}/executions/${execution.id}`;

  return (
    <article className="flex flex-wrap items-center justify-between gap-4 rounded-xl border bg-card px-4 py-3.5">
      <div className="flex min-w-0 flex-[1_1_280px] flex-col gap-1">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <Link
            to={detailPath}
            className="font-display text-base font-semibold text-foreground no-underline hover:underline"
          >
            {execution.scenarioName}
          </Link>
          <span className="type-caption text-muted-foreground">
            {execution.projectName} · Rev {execution.scenarioRevision} · #
            {execution.id}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 type-small">
          <span
            className={`inline-flex items-center gap-1.5 font-medium ${toneText[status.tone]}`}
          >
            <StatusIcon tone={status.tone} />
            {status.label}
          </span>
          <span className="inline-flex items-center gap-1 text-muted-foreground tabular-nums">
            <ClockIcon aria-hidden="true" className="size-3.5" />
            {formatDuration(execution.durationSeconds)}
          </span>
          <time
            dateTime={execution.createdAt}
            className="text-muted-foreground tabular-nums"
          >
            {formatTimestamp(execution.createdAt)}
          </time>
        </div>
        {execution.failureReason && (
          <p className="type-caption text-destructive">
            {execution.failureReason}
          </p>
        )}
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {onFilterScenario && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onFilterScenario(execution.scenarioId)}
            aria-label={`Filter by scenario ${execution.scenarioName}`}
          >
            <FilterIcon data-icon="inline-start" />
            This scenario
          </Button>
        )}
        <Link
          to={detailPath}
          className="inline-flex h-8 items-center rounded-md border px-3 type-small font-medium text-foreground no-underline hover:bg-accent"
        >
          Inspect
        </Link>
      </div>
    </article>
  );
}
