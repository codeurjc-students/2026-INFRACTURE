import { cn } from "cn";
import { useState } from "react";
import { Link } from "react-router";
import Notice, { NoticeAction } from "~/components/notice";
import PagedList from "~/components/paged-list";
import { Spinner } from "~/components/ui/spinner";
import { StatusIcon } from "~/features/scenario-canvas/components/status-icon";
import { toneText } from "~/features/scenario-canvas/execution-status";
import type { PageDTO } from "~/shared/model/PageDTO";
import {
  getExecutionHistory,
  type FinishedRuns,
} from "../api/execution-history-service";
import {
  dayLabel,
  executionOutcomeView,
  formatDuration,
  timeLabel,
} from "../history-format";
import type { ExecutionSummaryDTO } from "../model/ExecutionSummaryDTO";

export const runPath = (run: ExecutionSummaryDTO) =>
  `/projects/${run.projectId}/scenarios/${run.scenarioId}/executions/${run.id}`;

export const livePath = (projectId: number, scenarioId: number) =>
  `/projects/${projectId}/scenarios/${scenarioId}/live`;

const LISTS = { all: "All", failed: "Failed" } as const;
type ListName = keyof typeof LISTS;
type RunPage = PageDTO<ExecutionSummaryDTO>;

function RunLink({
  run,
  previous,
  current,
}: {
  run: ExecutionSummaryDTO;
  previous?: ExecutionSummaryDTO;
  current: number;
}) {
  const day = dayLabel(run.createdAt);
  const { label, tone } = executionOutcomeView(run);
  const text = run.failureReason ?? label;
  return (
    <>
      {(!previous || dayLabel(previous.createdAt) !== day) && <h2>{day}</h2>}
      <Link
        to={runPath(run)}
        aria-current={run.id === current ? "page" : undefined}
      >
        <time dateTime={run.createdAt}>{timeLabel(run.createdAt)}</time>
        <span className={cn("run-list-result", toneText[tone])}>
          {tone !== "paused" && <StatusIcon tone={tone} />}
          <span className="truncate" title={text}>
            {text}
          </span>
        </span>
        <span>
          {run.durationSeconds !== null && formatDuration(run.durationSeconds)}
        </span>
      </Link>
    </>
  );
}

// The finished runs of one scenario, newest first.
export default function RunList({
  scenarioId,
  runs,
  current,
}: {
  scenarioId: number;
  // Null when they could not be loaded.
  runs: FinishedRuns | null;
  current: number;
}) {
  const [name, setName] = useState<ListName>("all");
  // Without a page the list is loading; with null it failed.
  const [pages, setPages] = useState<Partial<Record<ListName, RunPage | null>>>(
    { all: runs?.page ?? null },
  );
  const page = pages[name];

  const loadPage = (list: ListName, number: number) =>
    getExecutionHistory(
      {
        scenarioId,
        result: list === "failed" ? "FAILED" : undefined,
        to: runs?.live?.createdAt,
      },
      number,
    );

  async function open(list: ListName) {
    setName(list);
    if (pages[list]) return;
    setPages((loaded) => ({ ...loaded, [list]: undefined }));
    const first = await loadPage(list, 0).catch(() => null);
    setPages((loaded) => ({ ...loaded, [list]: first }));
  }

  return (
    <nav aria-label="Runs of this scenario" className="run-list">
      <div role="group" aria-label="Which runs" className="run-tabs">
        {(Object.keys(LISTS) as ListName[]).map((list) => (
          <button
            key={list}
            type="button"
            aria-pressed={list === name}
            onClick={() => void open(list)}
          >
            {LISTS[list]}
          </button>
        ))}
      </div>
      {page === undefined ? (
        <Spinner className="m-2" />
      ) : page === null ? (
        <Notice
          title="The runs could not be loaded"
          actions={
            <NoticeAction onClick={() => void open(name)}>
              Try again
            </NoticeAction>
          }
        />
      ) : page.content.length === 0 ? (
        <p className="p-2 type-small text-muted-foreground">
          No run of this scenario has failed.
        </p>
      ) : (
        <PagedList
          key={name}
          initialPage={page}
          loadPage={(number) => loadPage(name, number)}
          noun="runs"
          listClassName="run-list-items"
          renderItem={(run, shown) => (
            <RunLink
              run={run}
              previous={shown[shown.indexOf(run) - 1]}
              current={current}
            />
          )}
        />
      )}
    </nav>
  );
}
