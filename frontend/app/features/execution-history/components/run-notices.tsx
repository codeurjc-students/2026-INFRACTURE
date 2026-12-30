import type { ReactNode } from "react";
import { useRevalidator } from "react-router";
import Notice, { NoticeAction } from "~/components/notice";
import { formatTimestamp } from "../history-format";
import { appliedFaults } from "../run-faults";
import type { RunRecord } from "../run-record";
import { failureOf, isLive, missesCounters } from "../run-series";

// Why there is nothing to draw, or null when there is.
function missingText(run: RunRecord) {
  const { evidence } = run.execution;
  if (run.samples.size === 0) {
    if (isLive(run)) return null;
    return evidence?.metrics.expiredAt
      ? `Metrics are kept ${evidence.metrics.retentionDays} days, and these are gone.`
      : "There are no readings: they start once every component is healthy.";
  }
  return missesCounters(run)
    ? "No request counts were read in this run. Infracture gets them only when its backend runs in Docker."
    : null;
}

// What neither the board nor the figures say about this run.
export default function RunNotices({
  run,
  scenarioName,
  children,
}: {
  run: RunRecord;
  scenarioName: string;
  children?: ReactNode;
}) {
  const revalidator = useRevalidator();
  const { execution } = run;
  // A component that falls is seen on the board. Any other reason is not.
  const seen = failureOf(run) !== null && appliedFaults(run).length === 0;
  const missing = missingText(run);
  return (
    <div className="run-notices">
      {children}
      {execution.failureReason && !seen && (
        <Notice title={execution.failureReason} />
      )}
      {missing && <p className="type-small text-muted-foreground">{missing}</p>}
      {execution.scenarioName && execution.scenarioName !== scenarioName && (
        <p className="type-small text-muted-foreground">
          {`The scenario was called ${execution.scenarioName} then.`}
        </p>
      )}
      {execution.interruptedAt && (
        <p className="type-small text-degraded-text">
          {`The backend restarted on ${formatTimestamp(execution.interruptedAt)} while it was ${(execution.interruptedPhase ?? "active").toLowerCase()}.`}
        </p>
      )}
      {execution.cleanupFailures > 0 && execution.cleanupError && (
        <Notice
          title={`The cleanup failed ${execution.cleanupFailures === 1 ? "once" : `${execution.cleanupFailures} times`}`}
          detail={execution.cleanupError}
        />
      )}
      {run.incomplete && (
        <Notice
          title="Some readings or events could not be loaded"
          actions={
            <NoticeAction
              disabled={revalidator.state === "loading"}
              onClick={() => void revalidator.revalidate()}
            >
              Try again
            </NoticeAction>
          }
        />
      )}
    </div>
  );
}
