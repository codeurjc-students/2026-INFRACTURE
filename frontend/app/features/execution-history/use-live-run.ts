import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useRevalidator } from "react-router";
import { stopExecution } from "~/features/scenario-canvas/api/execution-service";
import { HttpError } from "~/shared/api/api-fetch";
import { readOn, type RunRecord } from "./run-record";
import { isLive } from "./run-series";

// The components are read every five seconds, and what happens to them comes in between.
const EVERY_MS = 2_000;

// Follows the run that is going on. When it ends, the page loads again and goes to the finished run.
export function useLiveRun(
  loaded: RunRecord,
  { projectId, scenarioId }: { projectId: string; scenarioId: string },
) {
  const [run, setRun] = useState(loaded);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { revalidate } = useRevalidator();
  const reading = useRef(false);
  const { id } = loaded.execution;

  const read = useEffectEvent(async (left: () => boolean) => {
    if (document.visibilityState === "hidden" || reading.current) return;
    reading.current = true;
    try {
      // A failed read changes nothing on screen, and the next one asks for the same.
      const next = isLive(run)
        ? await readOn({ projectId, scenarioId }, run).catch(() => null)
        : run;
      if (!next || left()) return;
      setRun(next);
      if (!isLive(next)) await revalidate();
    } finally {
      reading.current = false;
    }
  });

  useEffect(() => {
    let gone = false;
    const timer = setInterval(() => void read(() => gone), EVERY_MS);
    return () => {
      gone = true;
      clearInterval(timer);
    };
  }, [id]);

  async function stop() {
    setStopping(true);
    setError(null);
    try {
      const execution = await stopExecution(projectId, scenarioId, id);
      setRun((before) => ({ ...before, execution }));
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

  return { run, stop, stopping, error };
}
