import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Notice, { NoticeAction } from "~/components/notice";
import { Spinner } from "~/components/ui/spinner";
import { describe } from "~/features/scenario-canvas/event-text";
import { nodeView } from "~/features/scenario-canvas/execution-status";
import type { ExecutionEventDTO } from "~/features/scenario-canvas/model/ExecutionEventDTO";
import { readEvents, type RunRecord } from "../run-record";
import { clock, LOAD } from "../run-series";
import { useMoment } from "./run-chart";

export interface RunLogs {
  lines: ExecutionEventDTO[];
  state: "waiting" | "loading" | "failed" | "done";
  retry: () => void;
}

// The logs of a run are long, so they are read only while someone is looking at them.
// Concurrent pulses coalesce into at most one in-flight read plus one follow-up.
export function useRunLogs(
  route: { projectId: string; scenarioId: string },
  executionId: number,
  wanted: boolean,
  // Changes when a run that goes on may have printed more.
  growth: number | null,
): RunLogs {
  const { projectId, scenarioId } = route;
  const [lines, setLines] = useState<ExecutionEventDTO[]>([]);
  const [state, setState] = useState<RunLogs["state"]>("waiting");
  // Where a new attempt goes on from.
  const cursor = useRef(0);
  const reading = useRef<"idle" | "reading" | "again">("idle");
  const wantedRef = useRef(wanted);
  wantedRef.current = wanted;
  const unmounted = useRef(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    unmounted.current = false;
    return () => {
      unmounted.current = true;
    };
  }, []);

  const load = useCallback(() => {
    if (!wantedRef.current || unmounted.current) return;
    if (reading.current !== "idle") {
      reading.current = "again";
      return;
    }
    reading.current = "reading";
    setState((before) => (before === "done" ? before : "loading"));
    const cancelled = () => unmounted.current || !wantedRef.current;
    readEvents(
      { projectId, scenarioId },
      executionId,
      "LOGS",
      cursor.current,
      (items, nextAfter) => {
        if (cancelled()) return;
        setLines((before) => {
          if (items.length === 0) return before;
          const lastId = before.at(-1)?.id ?? 0;
          const fresh = items.filter((item) => item.id > lastId);
          return fresh.length > 0 ? [...before, ...fresh] : before;
        });
        cursor.current = nextAfter;
      },
      cancelled,
    ).then(
      () => {
        const more = reading.current === "again";
        reading.current = "idle";
        if (cancelled()) return;
        setState("done");
        if (more) load();
      },
      () => {
        reading.current = "idle";
        if (!cancelled()) setState("failed");
      },
    );
  }, [projectId, scenarioId, executionId]);

  useEffect(() => {
    if (!wanted) return;
    load();
  }, [wanted, attempt, growth, load]);

  const retry = useCallback(() => setAttempt((before) => before + 1), []);
  return useMemo(() => ({ lines, state, retry }), [lines, state, retry]);
}

function wordsOf(event: ExecutionEventDTO, who: string | null) {
  if (event.cause === "FAILURE") return "The run failed";
  if (event.kind === "STATE" && event.status) {
    const { label } = nodeView(event.status);
    return who ? `${who}: ${label.toLowerCase()}` : label;
  }
  return who && event.componentKey
    ? `${who}: ${describe(event)}`
    : describe(event);
}

function isBad(event: ExecutionEventDTO) {
  return (
    event.cause === "FAILURE" ||
    event.type === "CLEANUP_FAILED" ||
    event.status === "EXITED" ||
    event.status === "UNHEALTHY"
  );
}

// Losing old evidence is expected, so it reads as plain text and not as an error.
function Expired({ what, days }: { what: string; days: number }) {
  return (
    <p className="type-small text-muted-foreground">
      {`${what} are kept ${days} days, and these are gone.`}
    </p>
  );
}

// What happened, in order. Pressing one line takes the page to that moment.
export default function RunEvents({
  run,
  only,
  logs,
  withLogs,
  onLogs,
}: {
  run: RunRecord;
  // One component, or the load: what it did and what it printed.
  only?: string;
  logs: RunLogs;
  withLogs: boolean;
  onLogs: (shown: boolean) => void;
}) {
  const { t: now, onPin } = useMoment();
  const { execution } = run;
  const { evidence } = execution;
  const names = useMemo(
    () => new Map(execution.components.map(({ key, name }) => [key, name])),
    [execution.components],
  );
  const { linesCount, shown } = useMemo(() => {
    const mine = (event: ExecutionEventDTO) =>
      only === undefined ||
      event.componentKey === (only === LOAD ? null : only);
    const lines = withLogs
      ? logs.lines.filter((event) => mine(event) && event.line?.trim())
      : [];
    const steps = only === LOAD ? [] : run.events.filter(mine);
    const startedAt = Date.parse(execution.createdAt);
    // The logs are saved in batches, after what happened meanwhile.
    const entries = [...steps, ...lines].map((event) => {
      const atMs = Date.parse(event.at);
      return {
        event,
        atMs,
        second: (atMs - startedAt) / 1000,
      };
    });
    entries.sort((a, b) => a.atMs - b.atMs || a.event.id - b.event.id);
    return { linesCount: lines.length, shown: entries };
  }, [run.events, execution.createdAt, only, withLogs, logs.lines]);
  const eventsGone = evidence?.events.expiredAt != null;
  const logsGone = evidence?.logs.expiredAt != null;

  return (
    <section aria-label="What happened" className="flex min-w-0 flex-col gap-2">
      <div className="flex min-h-7 items-center justify-between gap-4">
        {only && (
          <h3 className="font-display text-[15px] font-semibold">
            What happened here
          </h3>
        )}
        {!logsGone && (
          <label className="flex cursor-pointer items-center gap-1.5 type-small text-muted-foreground">
            <input
              type="checkbox"
              checked={withLogs}
              onChange={(event) => onLogs(event.target.checked)}
              className="accent-(--primary)"
            />
            Logs
          </label>
        )}
      </div>
      {eventsGone && only !== LOAD && (
        <Expired what="Events" days={evidence.events.retentionDays} />
      )}
      {logsGone && <Expired what="Logs" days={evidence.logs.retentionDays} />}
      {shown.length > 0 && (
        <ol className="run-events">
          {shown.map(({ event, second }) => {
            const who = event.componentKey
              ? (names.get(event.componentKey) ?? "Component")
              : "Load";
            return (
              <li key={event.id}>
                <button
                  type="button"
                  aria-current={
                    (now !== null && Math.abs(second - now) < 1) || undefined
                  }
                  onClick={() => onPin(Math.ceil(second))}
                >
                  <time dateTime={event.at}>{clock(second)}</time>
                  {event.kind === "LOG" ? (
                    <span className="font-mono text-xs leading-5 text-muted-foreground">
                      {!only && <span className="text-foreground">{who} </span>}
                      {event.line}
                    </span>
                  ) : (
                    <span className={isBad(event) ? "is-failed" : undefined}>
                      {wordsOf(event, only ? null : who)}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ol>
      )}
      {withLogs && logs.state === "loading" && (
        <p
          role="status"
          className="flex items-center gap-2 type-small text-muted-foreground"
        >
          <Spinner />
          Loading the logs…
        </p>
      )}
      {withLogs && logs.state === "failed" && (
        <Notice
          title="The logs could not be loaded"
          actions={<NoticeAction onClick={logs.retry}>Try again</NoticeAction>}
        />
      )}
      {withLogs &&
        !logsGone &&
        logs.state === "done" &&
        linesCount === 0 && (
        <p className="type-small text-muted-foreground">
          {only ? "It printed no logs." : "No logs were collected in this run."}
        </p>
      )}
    </section>
  );
}
