import { CrosshairIcon, PauseIcon, PlayIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "~/components/ui/button";
import { StatusIcon } from "~/features/scenario-canvas/components/status-icon";
import { toneText } from "~/features/scenario-canvas/execution-status";
import { findingsOf, type Finding } from "../run-findings";
import { isMain, measuresOf } from "../run-measures";
import { speedsFor, useRunPlayer } from "../run-player";
import type { RunRecord } from "../run-record";
import {
  clock,
  failureOf,
  isLive,
  LOAD,
  missesCounters,
  type RunFailure,
} from "../run-series";
import { FaultStrip, type FaultControls } from "./fault-controls";
import RunBoard from "./run-board";
import { MomentProvider } from "./run-chart";
import { PieceDetail } from "./run-details";
import RunEvents, { useRunLogs } from "./run-events";
import RunTable, { type Shown } from "./run-table";
import RunTimeline from "./run-timeline";

// What the chart draws until something else is pressed. Without a load, or without its counts, the processor
// is all there is.
const firstShown = (run: RunRecord): Shown =>
  run.execution.workload && !missesCounters(run)
    ? { id: LOAD, name: "traffic" }
    : { id: run.execution.components[0].key, name: "cpu" };

const measureOf = (run: RunRecord, { id, name }: Shown) =>
  measuresOf(run, id).find((one) => one.name === name);

const FINDING_TONE = {
  good: "healthy",
  warning: "degraded",
  failed: "failed",
} as const;

function Findings({
  findings,
  onOpen,
}: {
  findings: Finding[];
  onOpen: (finding: Finding) => void;
}) {
  return (
    <ul aria-label="What stands out" className="run-findings">
      {findings.map((finding) => (
        <li key={finding.text}>
          <span className={toneText[FINDING_TONE[finding.tone]]}>
            <StatusIcon tone={FINDING_TONE[finding.tone]} />
          </span>
          {finding.id ? (
            <button type="button" onClick={() => onOpen(finding)}>
              {finding.text}
            </button>
          ) : (
            finding.text
          )}
        </li>
      ))}
    </ul>
  );
}

function PlayerControls({
  player,
  length,
  t,
  failure,
}: {
  player: ReturnType<typeof useRunPlayer>;
  length: number;
  t: number | null;
  failure: RunFailure | null;
}) {
  return (
    <>
      <Button
        type="button"
        size="sm"
        title="Goes along what was recorded. Nothing runs again."
        onClick={player.toggle}
      >
        {player.playing ? (
          <PauseIcon data-icon="inline-start" />
        ) : (
          <PlayIcon data-icon="inline-start" />
        )}
        {player.playing ? "Pause" : "Play"}
      </Button>
      <span className="run-clock">
        <strong>{clock(t ?? 0)}</strong> / {clock(length)}
      </span>
      <div role="group" aria-label="Speed" className="run-tabs">
        {speedsFor(length).map((speed) => (
          <button
            key={speed}
            type="button"
            title={
              speed === 1
                ? "As it happened"
                : `${speed} times as fast as it was`
            }
            aria-pressed={player.speed === speed}
            onClick={() => player.setSpeed(speed)}
          >
            {speed}×
          </button>
        ))}
      </div>
      {failure && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          title="Right before the trouble began"
          onClick={() => player.goTo(Math.round(failure.began))}
        >
          <CrosshairIcon data-icon="inline-start" />
          Go to the failure
        </Button>
      )}
      {player.at !== null && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={player.showAll}
        >
          See the whole run
        </Button>
      )}
    </>
  );
}

function LiveControls({
  now,
  pinned,
  following,
  onFollow,
}: {
  now: number;
  pinned: number | null;
  following: boolean;
  onFollow: (following: boolean) => void;
}) {
  return (
    <>
      <div role="group" aria-label="Figures" className="run-tabs">
        {[true, false].map((follow) => (
          <button
            key={String(follow)}
            type="button"
            aria-pressed={pinned === null && following === follow}
            onClick={() => onFollow(follow)}
          >
            {follow ? "Right now" : "Since the start"}
          </button>
        ))}
      </div>
      <span className="run-clock">
        {pinned === null ? (
          <>
            Last reading at <strong>{clock(now)}</strong>
          </>
        ) : (
          <>
            Looking at <strong>{clock(pinned)}</strong>
          </>
        )}
      </span>
    </>
  );
}

// A run in full: what stands out, the design at work, one chart to go along it, and every component below.
export default function RunDashboard({
  run,
  route,
  selected,
  onSelect,
  logPulse = 0,
  faultControls,
}: {
  run: RunRecord;
  route: { projectId: string; scenarioId: string };
  selected: string | null;
  onSelect: (key: string | null) => void;
  logPulse?: number;
  faultControls?: FaultControls;
}) {
  const live = isLive(run);
  const { length } = run;
  const player = useRunPlayer(length);
  const [pointed, setPointed] = useState<number | null>(null);
  const [following, setFollowing] = useState(true);
  const [chosen, setChosen] = useState<Shown | null>(null);
  const [tab, setTab] = useState<"components" | "events">("components");
  // A component shows its logs from the start; the whole run has too many.
  const [allLogs, setAllLogs] = useState(false);
  const [ownLogs, setOwnLogs] = useState(true);
  const wanted = selected ? ownLogs : tab === "events" && allLogs;
  const logs = useRunLogs(
    route,
    run.execution.id,
    wanted,
    live ? logPulse : null,
  );

  const measured = run.samples.size > 0;
  // Without readings there may still be events to go through.
  const timed = measured || run.events.length > 0;
  const latest = useMemo(() => {
    let max = 0;
    for (const own of run.samples.values()) {
      const tail = own.at(-1);
      if (tail && tail.t > max) max = tail.t;
    }
    return max;
  }, [run]);
  // Up to the last thing known: a component may change between two readings.
  const now = live && following && measured ? length : null;
  const t = player.playing ? player.at : (pointed ?? player.at ?? now);
  const failure = failureOf(run);
  const findings = useMemo(() => findingsOf(run, t), [run, t]);

  // The run before may have had other components.
  const first = firstShown(run);
  const shown = chosen && measureOf(run, chosen) ? chosen : first;

  function open(id: string | null) {
    onSelect(id);
    if (id === null) return;
    const measures = measuresOf(run, id);
    setChosen({ id, name: (measures.find(isMain) ?? measures[0]).name });
  }

  return (
    <MomentProvider
      value={{
        t,
        length,
        failure: failure?.down ?? null,
        onPoint: setPointed,
        onPin: (second) => player.goTo(Math.min(length, second)),
      }}
    >
      <Findings
        findings={findings}
        onOpen={({ id, measure }) => {
          if (measure) setChosen({ id: id!, name: measure });
          else open(id!);
        }}
      />
      <FaultStrip run={run} controls={faultControls} onSelect={open} />
      <div className="run-board-fit">
        <RunBoard
          run={run}
          selected={selected}
          onSelect={open}
          faultControls={faultControls}
        />
      </div>
      {!measured && (
        <p className="type-small text-muted-foreground">
          {run.execution.evidence?.metrics.expiredAt
            ? `Metrics are kept ${run.execution.evidence.metrics.retentionDays} days, and these are gone.`
            : live
              ? "The components are starting. The figures come once all of them are healthy."
              : "There are no readings: they are taken while every component is healthy."}
        </p>
      )}
      {missesCounters(run) && (
        <p className="type-small text-muted-foreground">
          No request counts were read in this run. Infracture gets them only
          when its backend runs in Docker.
        </p>
      )}
      {(live ? measured : timed) && (
        <RunTimeline
          run={run}
          id={shown.id}
          measure={measureOf(run, shown)!}
          onJump={(second) => player.goTo(Math.min(length, second))}
          onClear={
            shown.id === first.id && shown.name === first.name
              ? undefined
              : () => setChosen(null)
          }
        >
          {live ? (
            <LiveControls
              now={latest}
              pinned={player.at}
              following={following}
              onFollow={(follow) => {
                setFollowing(follow);
                player.showAll();
              }}
            />
          ) : (
            <PlayerControls
              player={player}
              length={length}
              t={t}
              failure={failure}
            />
          )}
        </RunTimeline>
      )}
      <div className="run-below">
        {selected ? (
          <PieceDetail
            key={selected}
            run={run}
            id={selected}
            shown={shown}
            onShow={setChosen}
            onBack={() => {
              onSelect(null);
              setChosen(null);
            }}
            logs={logs}
            withLogs={ownLogs}
            onLogs={setOwnLogs}
            faultControls={faultControls}
          />
        ) : (
          <>
            <div className="run-below-head">
              <div role="group" aria-label="Show" className="run-tabs">
                <button
                  type="button"
                  aria-pressed={tab === "components"}
                  onClick={() => setTab("components")}
                >
                  Components
                </button>
                <button
                  type="button"
                  aria-pressed={tab === "events"}
                  onClick={() => setTab("events")}
                >
                  What happened
                </button>
              </div>
              {measured && tab === "components" && (
                <p className="type-small text-muted-foreground">
                  {t === null
                    ? live
                      ? "Totals since the start"
                      : `Totals of the whole run. The components were last read at ${clock(latest)}`
                    : t === now
                      ? "Right now"
                      : `At ${clock(t)}`}
                  . Press a figure to see it in the chart.
                </p>
              )}
            </div>
            {tab === "components" ? (
              <RunTable
                run={run}
                shown={shown}
                onShow={setChosen}
                onOpen={open}
              />
            ) : (
              <RunEvents
                run={run}
                logs={logs}
                withLogs={allLogs}
                onLogs={setAllLogs}
              />
            )}
          </>
        )}
      </div>
    </MomentProvider>
  );
}
