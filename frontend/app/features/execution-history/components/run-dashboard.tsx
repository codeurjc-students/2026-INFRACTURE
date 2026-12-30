import {
  PauseIcon,
  PlayIcon,
  ScrollTextIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "~/components/ui/button";
import { figuresOf, isMain } from "../run-measures";
import { marksOf, spanFor } from "../run-chapters";
import { canInjectFaults, openFaultFor } from "../run-faults";
import { speedsFor, useRunPlayer } from "../run-player";
import type { RunRecord } from "../run-record";
import { clock, failureOf, isLive, LOAD, secondsNow } from "../run-series";
import { FaultButton, type FaultControls } from "./fault-controls";
import RunBoard from "./run-board";
import { MomentProvider, useMoment, useTicking } from "./run-chart";
import RunEvents, { useRunLogs } from "./run-events";
import RunSetup from "./run-setup";
import RunTimeline from "./run-timeline";

// Enough to see the system at work before it fails.
const BEFORE = 10;

function LiveControls() {
  const { t, clock: read } = useMoment();
  return (
    <>
      <p className="run-clock">
        <strong>{clock(useTicking(read) ?? t ?? 0)}</strong>
      </p>
      <p className="run-live">
        <span aria-hidden="true" className="live-dot" />
        Live
      </p>
    </>
  );
}

function PlayerControls({
  player,
  fall,
  empty,
}: {
  player: ReturnType<typeof useRunPlayer>;
  // When something went down, if anything did.
  fall: number | null;
  // Everything it left has expired.
  empty: boolean;
}) {
  const { t, length } = useMoment();
  return (
    <>
      <p className="run-clock">
        <strong>{clock(t ?? length)}</strong>{" "}
        {t === null ? "in all" : `/ ${clock(length)}`}
      </p>
      <div className="flex gap-1.5">
        <Button
          type="button"
          size="sm"
          title="Goes along what was recorded. Nothing runs again."
          disabled={empty}
          onClick={player.toggle}
        >
          {player.playing ? (
            <PauseIcon data-icon="inline-start" />
          ) : (
            <PlayIcon data-icon="inline-start" />
          )}
          {player.playing ? "Pause" : "Play"}
        </Button>
        {player.at !== null ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            title="See the totals of the whole run"
            onClick={player.showAll}
          >
            Whole run
          </Button>
        ) : (
          fall !== null && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              title="From ten seconds before, as it happened"
              onClick={() => player.watch(Math.max(0, fall - BEFORE))}
            >
              Watch the failure
            </Button>
          )
        )}
      </div>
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
    </>
  );
}

// A run as a film: the design at work, and under it the figures and the only chart. While it goes on it is
// always the present, and once it ends a player goes along it.
export default function RunDashboard({
  run,
  route,
  selected,
  onSelect,
  logPulse = 0,
  startAt = null,
  faultControls,
}: {
  run: RunRecord;
  route: { projectId: string; scenarioId: string };
  selected: string | null;
  onSelect: (key: string | null) => void;
  logPulse?: number;
  // The moment a finished run opens at.
  startAt?: number | null;
  // Only while it goes on.
  faultControls?: FaultControls;
}) {
  const live = isLive(run);
  const { length } = run;
  const player = useRunPlayer(length, startAt);
  const [pointed, setPointed] = useState<number | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [panel, setPanel] = useState<"events" | "settings" | null>(null);
  const reading = panel === "events";
  // A component shows its logs from the start; the whole run has too many.
  const [allLogs, setAllLogs] = useState(false);
  const [ownLogs, setOwnLogs] = useState(true);
  const withLogs = selected ? ownLogs : allLogs;
  const logs = useRunLogs(
    route,
    run.execution.id,
    reading && withLogs,
    live ? logPulse : null,
  );

  // Up to the last thing known: a component may change between two readings.
  const t = live ? length : player.playing ? player.at : (pointed ?? player.at);
  // The fall that ended the run, or else the first one it went through.
  const fall =
    failureOf(run)?.down ?? marksOf(run).find(({ key }) => key)?.t ?? null;
  const figures = figuresOf(run, selected);
  // Another piece may not have the same figure: then, the one that tells how its type is doing.
  const drawn = figures.filter(({ fixed }) => !fixed);
  const shown =
    drawn.find(({ name }) => name === chosen) ?? drawn.find(isMain) ?? drawn[0];
  const { execution } = run;
  const read = useMemo(
    () => (live ? () => secondsNow(execution) : null),
    [live, execution],
  );

  const pin = (second: number) => player.goTo(Math.min(length, second));

  function faultButton(id: string) {
    if (!faultControls || !canInjectFaults(run) || id === LOAD) return null;
    return <FaultButton run={run} id={id} controls={faultControls} />;
  }

  function open(id: string | null) {
    onSelect(id);
    setChosen(null);
    // The whole system has no settings of its own.
    if (id === null && panel === "settings") setPanel(null);
  }

  return (
    <MomentProvider
      value={{
        t,
        length,
        span: live ? spanFor(length) : length,
        moving: live || player.playing,
        clock: read,
        seek: live ? null : { onPoint: setPointed, onPin: pin },
      }}
    >
      <div
        className="run-film"
        onKeyDown={(event) => {
          if (event.key !== "Escape" || document.fullscreenElement) return;
          if (panel) setPanel(null);
          else open(null);
        }}
      >
        <div className="run-screen">
          <RunBoard
            run={run}
            selected={selected}
            onSelect={open}
            // One that was stopped can always be started, also when another is chosen.
            action={(id) =>
              id === selected || openFaultFor(execution, id)
                ? faultButton(id)
                : null
            }
          />
        </div>
        {reading && (
          <RunEvents
            key={selected ?? ""}
            run={run}
            only={selected ?? undefined}
            logs={logs}
            withLogs={withLogs}
            onLogs={selected ? setOwnLogs : setAllLogs}
            now={t}
            onGo={live ? undefined : pin}
            onClose={() => setPanel(null)}
          />
        )}
        {panel === "settings" && selected !== null && (
          <RunSetup
            run={run}
            id={selected}
            onClose={() => setPanel(null)}
          />
        )}
        <RunTimeline
          run={run}
          id={selected}
          figures={figures}
          shown={shown}
          onShow={setChosen}
          onBack={() => open(null)}
          tools={
            <>
              {selected !== null && faultButton(selected)}
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-expanded={reading}
                title="Every event in order, and the logs"
                onClick={() => setPanel(reading ? null : "events")}
              >
                <ScrollTextIcon data-icon="inline-start" />
                {live ? "Events" : "What happened"}
              </Button>
              {selected !== null && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-expanded={panel === "settings"}
                  title="How it was set for this run"
                  onClick={() =>
                    setPanel(panel === "settings" ? null : "settings")
                  }
                >
                  <SlidersHorizontalIcon data-icon="inline-start" />
                  Settings
                </Button>
              )}
            </>
          }
        >
          {live ? (
            <LiveControls />
          ) : (
            <PlayerControls
              player={player}
              fall={fall}
              empty={run.samples.size === 0 && run.events.length === 0}
            />
          )}
        </RunTimeline>
      </div>
    </MomentProvider>
  );
}
