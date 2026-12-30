import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useRevalidator } from "react-router";
import {
  endExecutionFault,
  requestComponentFault,
  stopExecution,
} from "~/features/scenario-canvas/api/execution-service";
import type { FaultActionDTO } from "~/features/scenario-canvas/model/ExecutionDTO";
import { useExecutionEvents } from "~/features/scenario-canvas/use-execution-events";
import { HttpError } from "~/shared/api/api-fetch";
import { getExecutionDetail } from "./api/execution-history-service";
import {
  appendRunEvent,
  lastSampleIdOf,
  mergeRunExecution,
  mergeRunMetrics,
  readMetrics,
  readOn,
  type RunRecord,
} from "./run-record";
import { isLive } from "./run-series";

// Metrics are sampled every five seconds by TelemetryCollector and do not travel over SSE.
const METRICS_EVERY_MS = 5_000;

// Follows the run that is going on: events arrive in real time via SSE (PostgreSQL LISTEN/NOTIFY),
// while CPU, memory and Prometheus samples are fetched incrementally every five seconds.
// When the run is released, the route revalidates so Live redirects directly to Runs.
export function useLiveRun(
  loaded: RunRecord,
  { projectId, scenarioId }: { projectId: string; scenarioId: string },
) {
  const [run, setRun] = useState(loaded);
  const [logPulse, setLogPulse] = useState(0);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyFaultKeys, setBusyFaultKeys] = useState<Set<string>>(
    () => new Set(),
  );
  const [faultError, setFaultError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const { revalidate } = useRevalidator();

  const runRef = useRef(run);
  runRef.current = run;
  const unmounted = useRef(false);
  const sseUnavailable = useRef(false);
  const releasePending = useRef(false);
  const detailReading = useRef<"idle" | "reading" | "again">("idle");
  const metricsReading = useRef(false);
  const syncPending = useRef(false);
  const revalidated = useRef(false);

  const { id } = loaded.execution;
  const live = isLive(run);

  useEffect(() => {
    unmounted.current = false;
    return () => {
      unmounted.current = true;
    };
  }, []);

  const finishIfReleased = useEffectEvent(async () => {
    if (revalidated.current || unmounted.current) return;
    revalidated.current = true;
    await revalidate();
  });

  // Coalesced refresh of execution detail whenever the stream opens or a non-log event arrives.
  const refreshDetail = useEffectEvent(() => {
    if (detailReading.current !== "idle") {
      detailReading.current = "again";
      return;
    }
    detailReading.current = "reading";
    getExecutionDetail(projectId, scenarioId, id)
      .then((execution) => {
        if (unmounted.current) return;
        if (execution.phase === "RELEASED") {
          void finishIfReleased();
          return;
        }
        setRun((before) => mergeRunExecution(before, execution));
      })
      .catch(() => {
        // Nothing changes on screen; if RELEASED was already seen, periodic sync will finish it.
        if (releasePending.current) sseUnavailable.current = true;
      })
      .finally(() => {
        const more = detailReading.current === "again";
        detailReading.current = "idle";
        if (more && !unmounted.current && isLive(runRef.current)) {
          refreshDetail();
        }
      });
  });

  // Full incremental catch-up used on SSE reset or when SSE is unavailable (for example 429).
  const syncAll = useEffectEvent(async () => {
    if (!isLive(runRef.current)) return;
    if (metricsReading.current) {
      syncPending.current = true;
      return;
    }
    metricsReading.current = true;
    try {
      const next = await readOn({ projectId, scenarioId }, runRef.current).catch(
        () => null,
      );
      if (!next || unmounted.current) return;
      if (!isLive(next)) {
        void finishIfReleased();
        return;
      }
      setRun((before) => {
        let merged = mergeRunExecution(before, next.execution);
        for (const event of next.events) merged = appendRunEvent(merged, event);
        return mergeRunMetrics(merged, {
          components: [...next.components.values()],
          samples: [...next.samples.values()].flat(),
        });
      });
    } finally {
      metricsReading.current = false;
      if (syncPending.current && !unmounted.current) {
        syncPending.current = false;
        void syncAll();
      }
    }
  });

  // Incremental metrics poll every 5 s (or full syncAll if SSE became unavailable).
  const readMetricsTick = useEffectEvent(async () => {
    if (document.visibilityState === "hidden" || metricsReading.current) return;
    if (!isLive(runRef.current)) return;
    if (sseUnavailable.current) {
      await syncAll();
      return;
    }
    metricsReading.current = true;
    try {
      const metrics = await readMetrics(
        projectId,
        scenarioId,
        id,
        lastSampleIdOf(runRef.current.samples),
      ).catch(() => null);
      if (!metrics || unmounted.current) return;
      setRun((before) => mergeRunMetrics(before, metrics));
    } finally {
      metricsReading.current = false;
      if (syncPending.current && !unmounted.current) {
        syncPending.current = false;
        void syncAll();
      }
    }
  });

  useExecutionEvents(projectId, scenarioId, live ? id : null, refreshDetail, {
    initialCursor: loaded.events.at(-1)?.id ?? 0,
    // Refresh detail on every open/reconnect so phase changes between loader and SSE are never missed.
    onOpen: refreshDetail,
    onEvent: (event) => {
      if (event.kind === "LOG") {
        setLogPulse((before) => before + 1);
        return;
      }
      if (event.type === "PHASE" && event.phase === "RELEASED") {
        releasePending.current = true;
      }
      if (event.type === "FAULT" && event.targetKey) {
        const name =
          runRef.current.execution.components.find(
            (c) => c.key === event.targetKey,
          )?.name ?? event.targetKey;
        const message =
          event.faultStatus === "ACTIVE"
            ? `${name} stopped.`
            : event.faultStatus === "ENDED"
              ? `${name} fault ended.`
              : event.faultStatus === "FAILED"
                ? `${name} fault failed${event.reason ? `: ${event.reason}` : "."}`
                : event.faultStatus === "REVERTING"
                  ? `Starting ${name}.`
                  : `Stopping ${name}.`;
        setAnnouncement(message);
      }
      setRun((before) => appendRunEvent(before, event));
    },
    onReset: () => {
      void syncAll();
    },
    onUnavailable: () => {
      // Keep periodic full sync when SSE cannot be held (for example after 429 stream limit).
      sseUnavailable.current = true;
      void syncAll();
    },
  });

  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => void readMetricsTick(), METRICS_EVERY_MS);
    function onVisible() {
      if (document.visibilityState === "visible") {
        void readMetricsTick();
      }
    }
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [id, live]);

  async function stop() {
    setStopping(true);
    setError(null);
    try {
      const execution = await stopExecution(projectId, scenarioId, id);
      if (execution.phase === "RELEASED") {
        void finishIfReleased();
        return;
      }
      setRun((before) => mergeRunExecution(before, execution));
    } catch (caught) {
      setError(
        caught instanceof HttpError
          ? caught.message
          : "The run could not be stopped. Try again in a moment.",
      );
    } finally {
      setStopping(false);
    }
  }

  function upsertFault(fault: FaultActionDTO) {
    const rank: Record<FaultActionDTO["status"], number> = {
      PENDING: 0,
      ACTIVE: 1,
      REVERTING: 2,
      ENDED: 3,
      FAILED: 3,
    };
    setRun((before) => {
      const existing = before.execution.faults ?? [];
      const current = existing.find((item) => item.id === fault.id);
      // Ignore a late HTTP response that would regress a status already advanced over SSE.
      if (current && rank[fault.status] < rank[current.status]) {
        return before;
      }
      const next = current
        ? existing.map((item) => (item.id === fault.id ? fault : item))
        : [...existing, fault];
      return mergeRunExecution(before, { ...before.execution, faults: next });
    });
  }

  function markBusy(key: string, active: boolean) {
    setBusyFaultKeys((prev) => {
      const next = new Set(prev);
      if (active) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  async function stopComponent(componentKey: string) {
    const name =
      runRef.current.execution.components.find((c) => c.key === componentKey)
        ?.name ?? componentKey;
    markBusy(componentKey, true);
    setFaultError(null);
    setAnnouncement(`Stopping ${name}.`);
    try {
      const fault = await requestComponentFault(
        projectId,
        scenarioId,
        id,
        componentKey,
      );
      upsertFault(fault);
    } catch (caught) {
      const message =
        caught instanceof HttpError
          ? caught.message
          : `Could not stop ${name}. Try again in a moment.`;
      setFaultError(message);
      setAnnouncement(message);
    } finally {
      markBusy(componentKey, false);
    }
  }

  async function startComponent(faultId: number, componentKey: string) {
    const name =
      runRef.current.execution.components.find((c) => c.key === componentKey)
        ?.name ?? componentKey;
    markBusy(componentKey, true);
    setFaultError(null);
    setAnnouncement(`Starting ${name}.`);
    try {
      const fault = await endExecutionFault(
        projectId,
        scenarioId,
        id,
        faultId,
      );
      upsertFault(fault);
    } catch (caught) {
      const message =
        caught instanceof HttpError
          ? caught.message
          : `Could not start ${name}. Try again in a moment.`;
      setFaultError(message);
      setAnnouncement(message);
    } finally {
      markBusy(componentKey, false);
    }
  }

  return {
    run,
    logPulse,
    stop,
    stopping,
    error,
    announcement,
    faultControls: {
      busyKeys: busyFaultKeys,
      error: faultError,
      dismissError: () => setFaultError(null),
      stopComponent: (key: string) => void stopComponent(key),
      startComponent: (faultId: number, key: string) =>
        void startComponent(faultId, key),
    },
  };
}
