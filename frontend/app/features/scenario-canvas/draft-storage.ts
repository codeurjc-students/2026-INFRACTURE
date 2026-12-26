import { useEffect, useRef, useState } from "react";
import { toConnection } from "./connections";
import { toComponents, type CanvasState } from "./graph-reducer";
import type { ComponentDTO } from "./model/ComponentDTO";
import type { ConnectionDTO } from "./model/ConnectionDTO";
import type { WorkloadDTO } from "./model/WorkloadDTO";

// Unsaved work kept in this browser so it survives a reload, a discarded conflict or an expired session.
// It holds only what the user built on the canvas (names, positions, parameters, connections and the load),
// nothing secret.
export interface GraphDraft {
  // The revision the work started from; restoring it keeps the conflict check.
  baseRevision: number;
  components: ComponentDTO[];
  // Missing in drafts saved before connections existed.
  connections?: ConnectionDTO[];
  // Missing in drafts saved before loads existed; null when the user removed the load.
  workload?: WorkloadDTO | null;
  savedAt: string;
}

// The editor's graph as a draft. Built only here, so no copy can leave out a part of the graph.
export function toDraft(state: CanvasState): GraphDraft {
  return {
    baseRevision: state.revision,
    components: toComponents(state.nodes),
    connections: state.edges.map(toConnection),
    workload: state.workload,
    savedAt: new Date().toISOString(),
  };
}

// One draft per account and scenario, so another account on the same browser never sees it.
export function draftKey(userId: number, scenarioId: number) {
  return `infracture:scenario-draft:${userId}:${scenarioId}`;
}

// Storage can be full, blocked or edited by hand: any problem simply means there is no draft.
export function readDraft(key: string): GraphDraft | null {
  try {
    const draft = JSON.parse(localStorage.getItem(key) ?? "null");
    return Number.isInteger(draft?.baseRevision) &&
      Array.isArray(draft?.components)
      ? draft
      : null;
  } catch {
    return null;
  }
}

export function writeDraft(key: string, draft: GraphDraft) {
  try {
    localStorage.setItem(key, JSON.stringify(draft));
  } catch {
    // Without storage the editor still works; only the recovery is lost.
  }
}

export function clearDraft(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    // Nothing to clear when storage is not available.
  }
}

const DRAG_SAVE_DELAY_MS = 300;

// Keeps the browser copy in step with the editor. A draft found on opening is offered first and
// nothing is written over it until the user restores or discards it.
export function useGraphDraft(
  key: string | null,
  state: CanvasState,
  dragging = false,
) {
  const [pending, setPending] = useState<GraphDraft | null>(() =>
    key ? readDraft(key) : null,
  );
  const latestRef = useRef(state);
  latestRef.current = state;
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const keyRef = useRef(key);
  keyRef.current = key;

  useEffect(() => {
    if (!key || pending) return;
    if (state.dirty) {
      if (dragging) {
        if (timerRef.current === null) {
          timerRef.current = setTimeout(() => {
            timerRef.current = null;
            if (keyRef.current && latestRef.current.dirty) {
              writeDraft(keyRef.current, toDraft(latestRef.current));
            }
          }, DRAG_SAVE_DELAY_MS);
        }
        return;
      }
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      writeDraft(key, toDraft(state));
    } else if (state.status === "idle") {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      // Only once the server confirmed the save: a save in flight can still fail.
      clearDraft(key);
    }
  }, [
    key,
    pending,
    dragging,
    state.dirty,
    state.status,
    state.nodes,
    state.edges,
    state.workload,
    state.revision,
  ]);

  // Flush any throttled drag write before unmount or tab unload so nothing is lost.
  useEffect(() => {
    const flush = () => {
      if (timerRef.current === null) return;
      clearTimeout(timerRef.current);
      timerRef.current = null;
      if (keyRef.current && latestRef.current.dirty) {
        writeDraft(keyRef.current, toDraft(latestRef.current));
      }
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);

  return {
    pending,
    // The pending draft was handed to the editor; stop offering it.
    take: () => setPending(null),
    discard: () => {
      if (key) clearDraft(key);
      setPending(null);
    },
    // Keeps a version the user just discarded so it can be offered back.
    keep: (draft: GraphDraft) => {
      if (!key) return;
      writeDraft(key, draft);
      setPending(draft);
    },
  };
}
