// The example scenario of the landing: what each component depends on and what its fault does to the rest.
// The connections are ones the catalogue contracts allow.

export type NodeId =
  "checkout" | "events" | "orders" | "db" | "catalog" | "cache";
export type Health = "healthy" | "degraded" | "failed" | "recovering";

export const NODES: Record<
  NodeId,
  {
    type: string;
    name: string;
    setting: [string, string];
    // Column and row on a wide canvas and on a phone.
    wide: [number, number];
    compact: [number, number];
    // p95 of the catalog while this component is down. Null when nothing answers.
    p95: number | null;
    effect: string;
  }
> = {
  checkout: {
    type: "HTTP_SERVICE",
    name: "checkout",
    setting: ["delay", "0 ms"],
    wide: [0, 0],
    compact: [0, 0],
    p95: 184,
    effect: "no new orders reach the queue",
  },
  events: {
    type: "RABBITMQ",
    name: "events",
    setting: ["queue", "0"],
    wide: [1, 0],
    compact: [1, 0],
    p95: 184,
    effect: "checkout cannot publish orders",
  },
  orders: {
    type: "WORKER",
    name: "orders",
    setting: ["concurrency", "8"],
    wide: [2, 0],
    compact: [1, 1],
    p95: 184,
    effect: "orders wait in the queue",
  },
  catalog: {
    type: "HTTP_SERVICE",
    name: "catalog",
    setting: ["cache TTL", "60 s"],
    wide: [1, 1],
    compact: [0, 2],
    p95: null,
    effect: "nothing answers the load",
  },
  cache: {
    type: "REDIS",
    name: "cache",
    setting: ["hit rate", "98%"],
    wide: [0, 1],
    compact: [0, 1],
    p95: 740,
    effect: "every read goes to orders-db",
  },
  db: {
    type: "POSTGRESQL",
    name: "orders-db",
    setting: ["query delay", "0 ms"],
    wide: [2, 1],
    compact: [1, 2],
    p95: 2410,
    effect: "orders retries every write",
  },
};

export const NODE_IDS = Object.keys(NODES) as NodeId[];

// The first component depends on the second.
export const DEPENDENCIES: [NodeId, NodeId][] = [
  ["checkout", "events"],
  ["orders", "events"],
  ["orders", "db"],
  ["catalog", "db"],
  ["catalog", "cache"],
];

const BASELINE_P95 = 184;
const RECOVERING_P95 = 412;
const LOG_LINES = 3;

export interface LogLine {
  id: number;
  at: string;
  tone: Health | "";
  what: string;
  detail: string;
}

export interface ScenarioState {
  running: boolean;
  health: Record<NodeId, Health>;
  selected: NodeId | null;
  failed: NodeId | null;
  p95: number | null;
  log: LogLine[];
  note: string;
}

export type ScenarioAction =
  | { type: "draft" }
  | { type: "select"; id: NodeId | null }
  | { type: "toggle"; id: NodeId }
  | { type: "run" | "stop" | "spread" | "recovered"; at: string }
  | { type: "inject"; id: NodeId; at: string };

const ALL_HEALTHY = Object.fromEntries(
  NODE_IDS.map((id) => [id, "healthy"]),
) as Record<NodeId, Health>;

export const DRAFT: ScenarioState = {
  running: false,
  health: ALL_HEALTHY,
  selected: null,
  failed: null,
  p95: null,
  log: [
    {
      id: 0,
      at: "00:00",
      tone: "",
      what: "revision 14 saved",
      detail: "6 components, 5 connections, valid",
    },
  ],
  note: "Select a component, then press Inject fault.",
};

function say(
  state: ScenarioState,
  at: string,
  tone: Health,
  what: string,
  detail: string,
): LogLine[] {
  const id = (state.log.at(-1)?.id ?? 0) + 1;
  return [...state.log, { id, at, tone, what, detail }].slice(-LOG_LINES);
}

function run(state: ScenarioState, at: string): ScenarioState {
  return {
    ...state,
    running: true,
    health: ALL_HEALTHY,
    failed: null,
    p95: BASELINE_P95,
    log: say(
      state,
      at,
      "healthy",
      "run started",
      "6 containers on one network",
    ),
    note: "Running. Select a component, then press Inject fault.",
  };
}

export function scenarioReducer(
  state: ScenarioState,
  action: ScenarioAction,
): ScenarioState {
  switch (action.type) {
    case "draft":
      return DRAFT;
    case "select":
      return { ...state, selected: action.id };
    case "toggle": {
      const selected = state.selected === action.id ? null : action.id;
      const next = state.failed
        ? "Stop fault, then Inject fault"
        : "Inject fault";
      return {
        ...state,
        selected,
        note: selected
          ? `${NODES[selected].name} selected. Press ${state.running ? next : "Run"}.`
          : DRAFT.note,
      };
    }
    case "run":
      return run(state, action.at);
    case "inject": {
      const base = state.running ? state : run(state, action.at);
      const { name } = NODES[action.id];
      return {
        ...base,
        health: { ...ALL_HEALTHY, [action.id]: "failed" },
        selected: action.id,
        failed: action.id,
        p95: BASELINE_P95,
        log: say(
          base,
          action.at,
          "failed",
          `stop ${name}`,
          "fault action accepted",
        ),
        note:
          action.id === "orders"
            ? "orders is down and the catalog has not noticed: its work waits in the queue."
            : `${name} is down. Press Stop fault to bring it back.`,
      };
    }
    case "spread": {
      if (!state.failed) return state;
      const { p95, effect } = NODES[state.failed];
      const hit = DEPENDENCIES.filter(([, on]) => on === state.failed).map(
        ([id]) => id,
      );
      const health = { ...state.health };
      for (const id of hit) health[id] = "degraded";
      return {
        ...state,
        health,
        p95,
        log:
          hit.length > 0
            ? say(
                state,
                action.at,
                "degraded",
                `${hit.map((id) => NODES[id].name).join(", ")} degraded`,
                effect,
              )
            : say(state, action.at, "healthy", "nothing else is down", effect),
      };
    }
    case "stop": {
      if (!state.failed) return state;
      return {
        ...state,
        health: { ...ALL_HEALTHY, [state.failed]: "recovering" },
        failed: null,
        p95: RECOVERING_P95,
        log: say(
          state,
          action.at,
          "recovering",
          `start ${NODES[state.failed].name}`,
          "recovering",
        ),
        note: "Recovering. Pick another component and break it.",
      };
    }
    case "recovered": {
      const id = NODE_IDS.find((node) => state.health[node] === "recovering");
      if (!id) return state;
      return {
        ...state,
        health: ALL_HEALTHY,
        p95: BASELINE_P95,
        log: say(
          state,
          action.at,
          "healthy",
          `${NODES[id].name} healthy`,
          "catalog p95 0.18 s",
        ),
      };
    }
  }
}

export function connectionState(
  state: ScenarioState,
  [from, to]: [NodeId, NodeId],
): "draft" | Health {
  if (!state.running) return "draft";
  const ends = [state.health[from], state.health[to]];
  if (ends.includes("failed")) return "failed";
  return state.health[to] === "degraded" ? "degraded" : "healthy";
}

export function formatP95(state: ScenarioState) {
  if (!state.running) return "—";
  return state.p95 === null ? "errors" : `${(state.p95 / 1000).toFixed(2)} s`;
}
