import { XIcon } from "lucide-react";
import { cn } from "cn";
import { useMemo, type ReactNode } from "react";
import ComponentIcon, {
  formatComponentType,
} from "~/features/scenario-canvas/components/component-icon";
import { StatusIcon } from "~/features/scenario-canvas/components/status-icon";
import {
  loadView,
  nodeView,
  toneText,
} from "~/features/scenario-canvas/execution-status";
import { chaptersOf, marksOf } from "../run-chapters";
import type { Measure } from "../run-measures";
import { openFaultFor } from "../run-faults";
import type { RunRecord } from "../run-record";
import {
  formatRate,
  LOAD,
  peak,
  isLive,
  perSecond,
  roundUp,
  statusAt,
} from "../run-series";
import { RunChart, useMoment } from "./run-chart";
import RunFigures from "./run-figures";
import { IconButton, LoadIcon } from "./run-frame";

const SUFFIX = { "%": "%", ms: " ms" };

// Who the figures talk about.
function Subject({
  run,
  id,
  onBack,
}: {
  run: RunRecord;
  id: string | null;
  onBack: () => void;
}) {
  const { t } = useMoment();
  const { components } = run.execution;
  const component = components.find(({ key }) => key === id);
  if (id === null)
    return (
      <div className="run-subject">
        <h3>Whole system</h3>
        <p>
          {components.length === 1
            ? "1 component"
            : `${components.length} components`}
        </p>
      </div>
    );
  const status = component && statusAt(run, id, t);
  const stopping =
    isLive(run) && openFaultFor(run.execution, id)?.status === "PENDING";
  const view = stopping
    ? { label: "Stopping…", tone: "recovering" as const }
    : status
      ? nodeView(status)
      : component
        ? null
        : loadView(run.execution);
  return (
    <div className="run-subject">
      {component ? <ComponentIcon type={component.type} /> : <LoadIcon />}
      <h3 title={component?.name}>{component?.name ?? "Load"}</h3>
      <p>
        {view ? (
          <span className={cn("run-subject-status", toneText[view.tone])}>
            <StatusIcon tone={view.tone} />
            {view.label}
          </span>
        ) : (
          component && formatComponentType(component.type)
        )}
      </p>
      <IconButton label="Back to the whole system" onClick={onBack}>
        <XIcon />
      </IconButton>
    </div>
  );
}

// The player under the board: who is being watched, its figures, and the only chart of the page, which moves
// everything else.
export default function RunTimeline({
  run,
  id,
  figures,
  shown,
  onShow,
  onBack,
  tools,
  children,
}: {
  run: RunRecord;
  id: string | null;
  figures: Measure[];
  shown: Measure | undefined;
  onShow: (name: string) => void;
  onBack: () => void;
  tools: ReactNode;
  // The clock and the controls of time.
  children: ReactNode;
}) {
  const { kind, unit, points = [], failed, asked, bad } = shown ?? {};
  const drawn = kind === "COUNTER" ? perSecond(points) : points;
  const highest = peak(drawn);
  const top =
    unit === "%"
      ? Math.max(100, highest ?? 0)
      : roundUp(Math.max(highest ?? 0, asked ?? 0) * 1.05);
  const marks = useMemo(() => marksOf(run), [run]);
  const chapters = useMemo(() => chaptersOf(run), [run]);
  return (
    <section aria-label="Along the run" className="run-deck">
      <Subject run={run} id={id} onBack={onBack} />
      <div className="run-deck-head">
        <RunFigures
          figures={figures}
          shown={shown?.name ?? ""}
          onShow={onShow}
        />
        <div className="run-deck-tools">{tools}</div>
      </div>
      <div className="run-transport">{children}</div>
      <RunChart
        points={drawn}
        failed={failed}
        bad={bad}
        top={top}
        topLabel={
          highest === null
            ? ""
            : `${formatRate(top)}${kind === "COUNTER" ? "/s" : unit ? SUFFIX[unit] : ""}`
        }
        asked={id === null || id === LOAD ? asked : undefined}
        marks={marks}
        chapters={chapters}
      />
    </section>
  );
}
