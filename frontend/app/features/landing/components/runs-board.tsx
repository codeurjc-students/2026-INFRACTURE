import { useState, type CSSProperties } from "react";
import { StatusIcon } from "~/features/scenario-canvas/components/status-icon";
import type { Tone } from "~/features/scenario-canvas/execution-status";

type Result = "running" | "stopped" | "failed";

const RESULTS: Record<Result, { label: string; tone: Tone }> = {
  running: { label: "Running", tone: "healthy" },
  stopped: { label: "Stopped", tone: "paused" },
  failed: { label: "Failed", tone: "failed" },
};

const RUNS: {
  id: string;
  scenario: string;
  revision: string;
  faults: string;
  duration: string;
  result: Result;
  story: string;
}[] = [
  {
    id: "#41",
    scenario: "Black Friday peak",
    revision: "rev 14",
    faults: "2 faults",
    duration: "12:40",
    result: "running",
    story:
      "Snapshot of revision 14. orders-db was stopped at 04:12 and started again at 05:01; catalog p95 peaked at 2.41 s.",
  },
  {
    id: "#40",
    scenario: "Black Friday peak",
    revision: "rev 13",
    faults: "1 fault",
    duration: "09:12",
    result: "stopped",
    story:
      "cache stopped at 03:30 for two minutes. catalog went Degraded within a second and every read fell through to orders-db.",
  },
  {
    id: "#39",
    scenario: "Cache stampede",
    revision: "rev 6",
    faults: "3 faults",
    duration: "21:05",
    result: "stopped",
    story:
      "Three cache restarts in a row. The third one was absorbed: the reads kept up because the cache TTL was raised to 300 s in revision 6.",
  },
  {
    id: "#38",
    scenario: "Worker backlog",
    revision: "rev 3",
    faults: "0 faults",
    duration: "00:04",
    result: "failed",
    story:
      "orders-db never became healthy, so the run failed before the load started. Its containers and its network were removed.",
  },
  {
    id: "#37",
    scenario: "Single point of failure",
    revision: "rev 2",
    faults: "1 fault",
    duration: "06:51",
    result: "stopped",
    story:
      "checkout had a single replica behind the load balancer. Stopping it took every order down until it came back 48 s later.",
  },
  {
    id: "#36",
    scenario: "Balanced catalog",
    revision: "rev 9",
    faults: "2 faults",
    duration: "15:22",
    result: "stopped",
    story:
      "One of three catalog replicas stopped twice and nobody noticed: the load balancer sent its traffic to the other two.",
  },
  {
    id: "#35",
    scenario: "Black Friday peak",
    revision: "rev 12",
    faults: "4 faults",
    duration: "21:47",
    result: "stopped",
    story:
      "Latency of 800 ms added on catalog → orders-db. p95 crossed 1 s after 40 s of load and stayed there until the fault was lifted.",
  },
  {
    id: "#34",
    scenario: "Catalog baseline",
    revision: "rev 1",
    faults: "0 faults",
    duration: "04:10",
    result: "stopped",
    story: "A clean run to measure the baseline: catalog p95 0.18 s.",
  },
];

export default function RunsBoard() {
  const [open, setOpen] = useState<string | null>("#38");

  return (
    <div className="board" role="group" aria-label="Example runs">
      {RUNS.map((run, index) => {
        const isOpen = run.id === open;
        const result = RESULTS[run.result];
        const detailId = `run-${run.id.slice(1)}`;
        return (
          <div
            key={run.id}
            className={`run-wrap ${isOpen ? "is-open" : ""}`}
            style={{ "--i": index } as CSSProperties}
          >
            <button
              className="run"
              type="button"
              aria-expanded={isOpen}
              aria-controls={detailId}
              onClick={() => setOpen(isOpen ? null : run.id)}
            >
              <span className="id">{run.id}</span>
              <span className="scn">{run.scenario}</span>
              <span className="fact f-rev">{run.revision}</span>
              <span className="fact">{run.faults}</span>
              <span className="fact">{run.duration}</span>
              <span className="status" data-s={run.result}>
                <StatusIcon tone={result.tone} className="ico" />
                {result.label}
              </span>
            </button>
            <div className="run-detail" id={detailId} inert={!isOpen}>
              <div>
                <p>
                  <span className="txt">
                    <span className="facts-sm">
                      {`${run.id} · ${run.revision} · ${run.faults} · ${run.duration}`}
                    </span>
                    {run.story}
                  </span>
                </p>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
