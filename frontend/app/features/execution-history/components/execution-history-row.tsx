import { FilterIcon } from "lucide-react";
import type { CSSProperties } from "react";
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

// The bar is the length of the run next to the longest one on screen.
export default function ExecutionHistoryRow({
  execution,
  longestSeconds,
  onFilterScenario,
}: Readonly<{
  execution: ExecutionSummaryDTO;
  longestSeconds: number;
  onFilterScenario?: (scenarioId: number) => void;
}>) {
  const status = executionOutcomeView(execution);
  const detailPath = `/projects/${execution.projectId}/scenarios/${execution.scenarioId}/executions/${execution.id}`;
  const share = (execution.durationSeconds ?? longestSeconds) / longestSeconds;

  return (
    <article className="grid items-center gap-x-8 gap-y-3 border-t py-5 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_auto]">
      <div className="flex min-w-0 flex-col gap-1">
        <Link
          to={detailPath}
          className="font-display text-xl leading-[1.2] font-[640] tracking-[-0.02em] text-foreground no-underline [overflow-wrap:anywhere] hover:underline"
        >
          {execution.scenarioName}
        </Link>
        <span className="type-small text-muted-foreground [overflow-wrap:anywhere]">
          {execution.projectName} · Rev {execution.scenarioRevision} · #
          {execution.id}
        </span>
      </div>

      <div className={`flex min-w-0 flex-col gap-2 ${toneText[status.tone]}`}>
        <span
          aria-hidden="true"
          className="run-dots"
          style={{ "--share": `${Math.min(1, share) * 100}%` } as CSSProperties}
        />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 type-small">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <StatusIcon tone={status.tone} />
            {status.label}
          </span>
          <span className="text-foreground tabular-nums">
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
          <p className="type-small text-destructive [overflow-wrap:anywhere]">
            {execution.failureReason}
          </p>
        )}
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2 md:justify-end">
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
