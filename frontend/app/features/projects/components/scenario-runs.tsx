import { cn } from "cn";
import { CircleXIcon, TriangleAlertIcon } from "lucide-react";
import type { ExecutionSummaryDTO } from "~/features/execution-history/model/ExecutionSummaryDTO";
import { formatUpdated } from "../details-form-data";

const DOTS = 5;
const STEP = 6;

const isActive = (run: ExecutionSummaryDTO) => run.phase !== "RELEASED";

export const wentWrong = (run: ExecutionSummaryDTO | undefined) =>
  run?.outcome === "FAILED" || run?.outcome === "INTERRUPTED";

// One more dot from ten seconds, thirty, a minute and a half, and five minutes.
function runDots(seconds: number | null) {
  return (
    1 + [10, 30, 90, 300].filter((limit) => (seconds ?? 0) >= limit).length
  );
}

function runColor(run: ExecutionSummaryDTO) {
  if (isActive(run)) return "var(--healthy-text)";
  if (run.outcome === "FAILED") return "var(--failed-fill)";
  if (run.outcome === "INTERRUPTED") return "var(--degraded-fill)";
  return "var(--ink-muted)";
}

// The last runs as columns of dots, oldest first: taller is longer, and the colour is the result.
export function RunColumns({ runs }: { runs: ExecutionSummaryDTO[] }) {
  if (runs.length === 0) return null;
  const width = runs.length * STEP;
  const height = DOTS * STEP;
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      aria-hidden="true"
    >
      {[...runs]
        .reverse()
        .flatMap((run, x) =>
          Array.from({ length: runDots(run.durationSeconds) }, (_, y) => (
            <circle
              key={`${run.id}-${y}`}
              cx={x * STEP + STEP / 2}
              cy={height - y * STEP - STEP / 2}
              r={2.1}
              fill={runColor(run)}
            />
          )),
        )}
    </svg>
  );
}

function lastRunView(run: ExecutionSummaryDTO) {
  if (isActive(run)) {
    return { word: "Running", tone: "text-healthy-text", Icon: null };
  }
  if (run.outcome === "FAILED") {
    return { word: "Failed", tone: "text-destructive", Icon: CircleXIcon };
  }
  if (run.outcome === "INTERRUPTED") {
    return {
      word: "Interrupted",
      tone: "text-degraded-text",
      Icon: TriangleAlertIcon,
    };
  }
  return { word: "Ran", tone: "text-muted-foreground", Icon: null };
}

// How the last run ended. The compact one leaves out when.
export function LastRun({
  run,
  compact = false,
}: {
  run: ExecutionSummaryDTO;
  compact?: boolean;
}) {
  const { word, tone, Icon } = lastRunView(run);
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 type-small whitespace-nowrap",
        tone,
      )}
    >
      {Icon && <Icon aria-hidden="true" className="size-3.5 shrink-0" />}
      {compact || isActive(run)
        ? word
        : `${word} ${formatUpdated(run.createdAt)}`}
    </span>
  );
}
