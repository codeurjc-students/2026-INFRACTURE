import {
  AlertCircleIcon,
  PlayIcon,
  PowerOffIcon,
  RefreshCwIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "cn";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import type {
  ExecutionDTO,
  FaultActionDTO,
} from "~/features/scenario-canvas/model/ExecutionDTO";
import type { RunRecord } from "../run-record";
import { clock, isLive } from "../run-series";

export interface FaultControls {
  busyKeys: ReadonlySet<string>;
  error: string | null;
  dismissError: () => void;
  stopComponent: (componentKey: string) => void;
  startComponent: (faultId: number, componentKey: string) => void;
}

export function canInjectFaults(run: RunRecord): boolean {
  return (
    isLive(run) &&
    run.execution.phase === "RUNNING" &&
    run.execution.stopCause === null
  );
}

export function openFaultFor(
  execution: ExecutionDTO,
  componentKey: string,
): FaultActionDTO | undefined {
  return (execution.faults ?? []).find(
    (fault) =>
      fault.target.kind === "COMPONENT" &&
      fault.target.key === componentKey &&
      (fault.status === "PENDING" ||
        fault.status === "ACTIVE" ||
        fault.status === "REVERTING"),
  );
}

export function latestFailedFaultFor(
  execution: ExecutionDTO,
  componentKey: string,
): FaultActionDTO | undefined {
  const list = execution.faults ?? [];
  for (let i = list.length - 1; i >= 0; i--) {
    const fault = list[i];
    if (fault.target.kind === "COMPONENT" && fault.target.key === componentKey) {
      return fault.status === "FAILED" ? fault : undefined;
    }
  }
  return undefined;
}

function ElapsedSince({ iso }: { iso: string }) {
  const [seconds, setSeconds] = useState(() =>
    Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000)),
  );
  useEffect(() => {
    const timer = setInterval(
      () =>
        setSeconds(
          Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000)),
        ),
      1_000,
    );
    return () => clearInterval(timer);
  }, [iso]);
  return <span className="tabular-nums">{clock(seconds)}</span>;
}

function RecoveryCountdown({ seconds }: { seconds: number }) {
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    const timer = setInterval(() => setLeft((prev) => Math.max(0, prev - 1)), 1_000);
    return () => clearInterval(timer);
  }, []);
  return <span className="tabular-nums">{left}s</span>;
}

// Single compact Stop/Start button for a component. Uses one <Button> element across all states with
// aria-disabled so keyboard focus stays on the control while pending/reverting and Escape still reaches the board.
// Uses Infrared exclusively for the fault-injecting Stop action (DESIGN.md).
export function FaultActionButton({
  componentKey,
  componentName,
  fault,
  busy,
  compact = false,
  onStop,
  onStart,
}: {
  componentKey: string;
  componentName: string;
  fault: FaultActionDTO | undefined;
  busy: boolean;
  compact?: boolean;
  onStop: (componentKey: string) => void;
  onStart: (faultId: number, componentKey: string) => void;
}) {
  const status = fault?.status;
  const transitional = status === "PENDING" || status === "REVERTING";
  const unavailable = transitional || busy;
  const isActive = status === "ACTIVE";
  const isInject = !transitional && !isActive;

  const ariaLabel =
    status === "PENDING"
      ? `Stopping ${componentName}`
      : status === "REVERTING"
        ? `Starting ${componentName}`
        : isActive
          ? `Start ${componentName}`
          : `Stop ${componentName}`;

  const label =
    status === "PENDING"
      ? "Stopping…"
      : status === "REVERTING"
        ? "Starting…"
        : isActive
          ? "Start"
          : "Stop";

  return (
    <Button
      type="button"
      variant={isInject ? "default" : "outline"}
      size="sm"
      aria-label={ariaLabel}
      aria-disabled={unavailable || undefined}
      className={cn(
        "run-fault-action",
        isInject && "run-fault-inject",
        compact && "is-compact",
      )}
      onClick={(event) => {
        event.stopPropagation();
        if (unavailable) return;
        if (isActive && fault) onStart(fault.id, componentKey);
        else onStop(componentKey);
      }}
    >
      {transitional || busy ? (
        <Spinner data-icon="inline-start" aria-hidden="true" />
      ) : isActive ? (
        <PlayIcon data-icon="inline-start" aria-hidden="true" />
      ) : (
        <PowerOffIcon data-icon="inline-start" aria-hidden="true" />
      )}
      {label}
    </Button>
  );
}

// Quiet single-line strip above the board. Renders nothing when everything is healthy with no open,
// failed or recovering faults.
export function FaultStrip({
  run,
  controls,
  onSelect,
}: {
  run: RunRecord;
  controls?: FaultControls;
  onSelect: (key: string) => void;
}) {
  const [dismissedFailedIds, setDismissedFailedIds] = useState<number[]>([]);
  if (!isLive(run)) return null;
  const { execution } = run;
  const faults = execution.faults ?? [];
  const openFaults = faults.filter(
    (f) =>
      f.status === "PENDING" ||
      f.status === "ACTIVE" ||
      f.status === "REVERTING",
  );
  // Keep at most the latest failure per component, hiding old failures once a newer fault exists for it.
  const latestByTarget = new Map<string, FaultActionDTO>();
  for (const fault of faults) {
    latestByTarget.set(`${fault.target.kind}:${fault.target.key}`, fault);
  }
  const failedFaults = [...latestByTarget.values()].filter(
    (f) => f.status === "FAILED" && !dismissedFailedIds.includes(f.id),
  );
  const recovery =
    canInjectFaults(run) && execution.recoverySecondsLeft != null
      ? execution.recoverySecondsLeft
      : null;
  const inlineError = controls?.error ?? null;

  if (
    openFaults.length === 0 &&
    failedFaults.length === 0 &&
    recovery === null &&
    inlineError === null
  ) {
    return null;
  }

  const nameOf = (key: string) =>
    execution.components.find((c) => c.key === key)?.name ?? key;

  return (
    <div className="run-fault-strip" role="region" aria-label="Active faults">
      {openFaults.map((fault) => {
        const name = nameOf(fault.target.key);
        const busy = controls?.busyKeys.has(fault.target.key) ?? false;
        return (
          <div
            key={fault.id}
            className={cn(
              "run-fault-chip",
              fault.status === "ACTIVE" && "is-active",
            )}
          >
            <button
              type="button"
              className="run-fault-chip-name"
              onClick={() => onSelect(fault.target.key)}
            >
              {fault.status === "ACTIVE" ? (
                <PowerOffIcon aria-hidden="true" className="size-3.5" />
              ) : (
                <Spinner aria-hidden="true" className="size-3.5" />
              )}
              <span>{name}</span>
            </button>
            <span className="run-fault-chip-meta">
              {fault.status === "PENDING" && "Stopping…"}
              {fault.status === "REVERTING" && "Starting…"}
              {fault.status === "ACTIVE" && (
                <>
                  Stopped{" "}
                  {fault.startedAt && <ElapsedSince iso={fault.startedAt} />}
                </>
              )}
            </span>
            {controls && fault.status === "ACTIVE" && canInjectFaults(run) && (
              <button
                type="button"
                disabled={busy}
                aria-label={`Start ${name}`}
                className="run-fault-chip-start"
                onClick={() => controls.startComponent(fault.id, fault.target.key)}
              >
                <PlayIcon aria-hidden="true" className="size-3" />
                Start
              </button>
            )}
          </div>
        );
      })}
      {recovery !== null && (
        <div className="run-fault-recovery">
          <RefreshCwIcon aria-hidden="true" className="size-3.5" />
          <span>
            Recovering ·{" "}
            <RecoveryCountdown key={recovery} seconds={recovery} />
          </span>
        </div>
      )}
      {failedFaults.map((fault) => {
        const name = nameOf(fault.target.key);
        return (
          <div key={fault.id} className="run-fault-error" role="alert">
            <AlertCircleIcon aria-hidden="true" className="size-3.5 shrink-0" />
            <span>
              <strong>{name}</strong>:{" "}
              {fault.failureReason ?? "Fault could not be applied"}
            </span>
            <button
              type="button"
              aria-label={`Dismiss ${name} fault error`}
              onClick={() =>
                setDismissedFailedIds((prev) => [...prev, fault.id])
              }
            >
              <XIcon aria-hidden="true" className="size-3.5" />
            </button>
          </div>
        );
      })}
      {inlineError && controls && (
        <div className="run-fault-error" role="alert">
          <AlertCircleIcon aria-hidden="true" className="size-3.5 shrink-0" />
          <span>{inlineError}</span>
          <button
            type="button"
            aria-label="Dismiss fault error"
            onClick={controls.dismissError}
          >
            <XIcon aria-hidden="true" className="size-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

// Subtle hairline spans under the chart for faults that actually applied (startedAt != null).
// Visible in both Live and read-only Runs.
export function FaultSpans({
  run,
  onJump,
}: {
  run: RunRecord;
  onJump?: (second: number) => void;
}) {
  const startedAtMs = Date.parse(run.execution.createdAt);
  const applied = (run.execution.faults ?? []).filter(
    (fault) => fault.startedAt !== null,
  );
  if (applied.length === 0) return null;

  const nameOf = (key: string) =>
    run.execution.components.find((c) => c.key === key)?.name ?? key;

  return (
    <ul className="run-fault-spans" aria-label="Faults">
      {applied.map((fault) => {
        const start = Math.max(
          0,
          Math.min(
            run.length,
            (Date.parse(fault.startedAt!) - startedAtMs) / 1000,
          ),
        );
        const end = fault.endedAt
          ? Math.max(
              start,
              Math.min(
                run.length,
                (Date.parse(fault.endedAt) - startedAtMs) / 1000,
              ),
            )
          : run.length;
        const leftPct = (start / run.length) * 100;
        const widthPct = Math.max(0.8, ((end - start) / run.length) * 100);
        const label = `${nameOf(fault.target.key)} stopped`;
        const detail = `${label} from ${clock(start)}${fault.endedAt ? ` to ${clock(end)}` : ""}`;
        return (
          <li key={fault.id}>
            <button
              type="button"
              className={cn(
                "run-fault-span",
                fault.status === "ACTIVE" && "is-active",
              )}
              aria-label={detail}
              title={detail}
              onClick={() => onJump?.(Math.round(start))}
            >
              <span className="run-fault-span-label">{label}</span>
              <span className="run-fault-span-track" aria-hidden="true">
                <span
                  className="run-fault-span-bar"
                  style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                />
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
