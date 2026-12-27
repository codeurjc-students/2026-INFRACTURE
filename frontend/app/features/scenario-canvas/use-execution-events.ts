import { useEffect, useEffectEvent } from "react";
import { renewSession } from "~/shared/api/api-fetch";
import { executionEventsUrl } from "./api/execution-service";
import type { ExecutionDTO } from "./model/ExecutionDTO";
import type { ExecutionEventDTO } from "./model/ExecutionEventDTO";

export interface ExecutionEventsOptions {
  initialCursor?: number;
  onOpen?: () => void;
  onEvent?: (event: ExecutionEventDTO) => void;
  onReset?: (snapshot: Partial<ExecutionDTO>) => void;
  onUnavailable?: () => void;
}

// Follows one execution's event stream (#92). The stream ends every 5 minutes with the access token: the
// server sends "renew", the page renews the session and reopens after the last event, so nothing is lost
// or repeated and the user sees no reconnection. onChange runs for every state or lifecycle event, so the
// caller can read the execution again; log lines change nothing.
export function useExecutionEvents(
  projectId: string,
  scenarioId: string,
  executionId: number | null,
  onChange: () => void,
  options: ExecutionEventsOptions = {},
) {
  // Always the latest callbacks, without reopening the stream when they change.
  const notifyChange = useEffectEvent(onChange);
  const notifyOpen = useEffectEvent(() => {
    options.onOpen?.();
  });
  const notifyEvent = useEffectEvent((event: ExecutionEventDTO) => {
    options.onEvent?.(event);
  });
  const notifyReset = useEffectEvent((snapshot: Partial<ExecutionDTO>) => {
    options.onReset?.(snapshot);
  });
  const notifyUnavailable = useEffectEvent(() => {
    options.onUnavailable?.();
  });
  const readInitialCursor = useEffectEvent(() => options.initialCursor ?? 0);

  useEffect(() => {
    if (executionId === null) return;
    const id = executionId;
    let source: EventSource | null = null;
    let cursor = readInitialCursor();
    let finished = false;
    // Refusals in a row without the stream opening; a second one means renewing does not help.
    let refusals = 0;

    function open() {
      if (finished) return;
      const current = new EventSource(
        executionEventsUrl(projectId, scenarioId, id, cursor),
      );
      source = current;
      current.onopen = () => {
        refusals = 0;
        if (!finished) notifyOpen();
      };
      for (const kind of ["state", "event", "log"]) {
        current.addEventListener(kind, (message) =>
          receive(JSON.parse((message as MessageEvent<string>).data)),
        );
      }
      // The cursor is gone, for example purged: the page reloads the current state.
      // A released execution will never emit again, so close the stream to prevent reconnecting in a loop.
      current.addEventListener("reset", (message) => {
        // The snapshot covers every event up to its id, so a reopened stream continues from there.
        cursor = Number((message as MessageEvent<string>).lastEventId) || 0;
        let snapshot: Partial<ExecutionDTO> = {};
        try {
          snapshot = JSON.parse(
            (message as MessageEvent<string>).data,
          ) as Partial<ExecutionDTO>;
          if (snapshot.phase === "RELEASED") {
            finished = true;
            current.close();
          }
        } catch {
          // Non-JSON payload still reloads via notifyChange.
        }
        notifyReset(snapshot);
        notifyChange();
      });
      current.addEventListener("renew", (message) => {
        cursor = JSON.parse((message as MessageEvent<string>).data).after;
        current.close();
        void reopen();
      });
      current.onerror = () => {
        if (current.readyState !== EventSource.CLOSED) {
          // The browser reconnects on its own and resumes with Last-Event-ID.
          return;
        }
        current.close();
        refusals += 1;
        if (refusals <= 1) void reopen();
        else if (!finished) notifyUnavailable();
      };
    }

    function receive(event: ExecutionEventDTO) {
      if (event.id <= cursor) return;
      cursor = event.id;
      notifyEvent(event);
      if (event.kind !== "LOG") notifyChange();
      if (event.type === "PHASE" && event.phase === "RELEASED") {
        finished = true;
        source?.close();
      }
    }

    async function reopen() {
      if (await renewSession()) open();
      else if (!finished) notifyUnavailable();
    }

    open();
    return () => {
      finished = true;
      source?.close();
    };
  }, [projectId, scenarioId, executionId]);
}
