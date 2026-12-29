import "@xyflow/react/dist/style.css";
import {
  Background,
  BackgroundVariant,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeChange,
  type NodeChange,
} from "@xyflow/react";
import {
  CheckIcon,
  CircleXIcon,
  HistoryIcon,
  InfoIcon,
  LockIcon,
  SaveIcon,
  TriangleAlertIcon,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ComponentProps,
  type DragEvent,
  type ReactNode,
} from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { cn } from "cn";
import Notice, { noticeAction, NoticeAction } from "~/components/notice";
import { Button, buttonVariants } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import type { ComponentTemplateDTO } from "~/features/component-catalogue/model/ComponentTemplateDTO";
import type { ComponentTypeContractDTO } from "~/features/component-catalogue/model/ComponentTypeContractDTO";
import type { WorkloadProfileDTO } from "~/features/component-catalogue/model/WorkloadProfileDTO";
import { disabledTemplateNames } from "~/features/projects/clone-scenario";
import CloneScenarioTrigger from "~/features/projects/components/clone-scenario-trigger";
import { formatDateTime } from "~/features/projects/details-form-data";
import type { ProjectDTO } from "~/features/projects/model/ProjectDTO";
import type { ScenarioDTO } from "~/features/projects/model/ScenarioDTO";
import { HttpError } from "~/shared/api/api-fetch";
import { getGraph, saveGraph } from "../api/graph-service";
import type { ExecutionDTO } from "../model/ExecutionDTO";
import {
  NODE_HEIGHT,
  NODE_WIDTH,
  readsFromTarget,
  STAGE_HEIGHT,
} from "../canvas-pieces";
import { useExecution } from "../use-execution";
import { RunButton } from "./run-button";
import {
  BOARD_EXTENT,
  VIEW_EXTENT,
  configurationOf,
  FLOW_THEME,
  LOAD_ID,
  loadLabel,
  nodePorts,
  portLabelOf,
  READERS_HANDLE,
  toLoadEdge,
  toLoadNode,
  type CanvasNode,
  useBoardViewport,
} from "../canvas-view";
import {
  connectionId,
  connectionIssue,
  offeredCapabilitiesMap,
  receivesLoad,
} from "../connections";
import {
  draftKey,
  toDraft,
  useGraphDraft,
  type GraphDraft,
} from "../draft-storage";
import {
  graphReducer,
  MAX_COMPONENTS,
  toCanvasState,
  toSaveGraph,
  type CanvasState,
  type ComponentNode as ComponentNodeModel,
} from "../graph-reducer";
import type { ScenarioGraphDTO } from "../model/ScenarioGraphDTO";
import type { ValidationIssueDTO } from "../model/ValidationIssueDTO";
import type { WorkloadDTO } from "../model/WorkloadDTO";
import { formatComponentType } from "./component-icon";
import { DraggedCable } from "./cable";
import BoardMap, { BoardEdge } from "./board-map";
import CanvasZoom from "./canvas-zoom";
import ComponentNode, { type DisplayedNode } from "./component-node";
import ComponentPalette, { TEMPLATE_MIME } from "./component-palette";
import IssueList, { type LocatedIssue } from "./issue-list";
import LoadNodeView from "./load-node";
import NodeInspector, { type NodeConnection } from "./node-inspector";
import ScenarioBar from "./scenario-bar";
import ScenarioDetails from "./scenario-details";
import WireEdgeView, { type WireEdge } from "./wire-edge";
import WorkloadInspector, { randomSeed } from "./workload-inspector";

// Only to show "⌘S" or "Ctrl S" in the save button tooltip.
const isMac =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad/.test(navigator.platform);
// Shown when an error does not come from the backend (for example, no network).
const GENERIC_ERROR = "Something went wrong. Try again in a moment.";

// What the engine was doing when a backend restart found the experiment open.
const interruptedDoing: Record<
  NonNullable<ExecutionDTO["interruptedPhase"]>,
  string
> = {
  RESERVED: "about to start",
  STARTING: "starting",
  RUNNING: "running",
  STOPPING: "stopping",
};
// Tells React Flow what draws each type of node.
// Defined outside the component so React Flow does not get a new object on every render.
const nodeTypes = { component: ComponentNode, load: LoadNodeView };
const edgeTypes = { wire: WireEdgeView };
const DELETE_KEYS = ["Backspace", "Delete"];

// From this width the inspector floats over the canvas; below it, it goes under it.
const isWide = () =>
  window.matchMedia?.("(min-width: 1024px)").matches ?? false;
const INSPECTOR_ROOM = 356;

// The room to leave around the scenario when framing it, clear of what floats over the canvas.
const FRAME = { top: 112, right: 48, bottom: 72, left: 48 };
function framePadding(panelOpen: boolean) {
  const right = panelOpen && isWide() ? INSPECTOR_ROOM : FRAME.right;
  return {
    top: `${FRAME.top}px`,
    right: `${right}px`,
    bottom: `${FRAME.bottom}px`,
    left: `${FRAME.left}px`,
  } as const;
}

// Everything the route loaded.
interface ScenarioCanvasProps {
  project: ProjectDTO;
  scenario: ScenarioDTO;
  graph: ScenarioGraphDTO;
  templates: ComponentTemplateDTO[];
  contracts: ComponentTypeContractDTO[];
  // The load profiles, with the limits the backend applies.
  workloadProfiles: WorkloadProfileDTO[];
  // The scenario's latest execution, or null when it has never run.
  execution: ExecutionDTO | null;
  // The signed-in account; the local draft is kept per account. Without it there is no draft.
  userId?: number;
  // Goes to another scenario of the project; it stands next to the name.
  switcher?: ReactNode;
}

// The backend explains its errors in the ProblemDetail "detail"; anything else gets a generic message.
function errorMessage(error: unknown) {
  return error instanceof HttpError ? error.message : GENERIC_ERROR;
}

// Explains where a recovered draft comes from and whether the scenario changed since.
function draftDescription(draft: GraphDraft, revision: number) {
  const when = `Last edited ${formatDateTime(draft.savedAt)}.`;
  if (draft.baseRevision === revision) return when;
  return `${when} The scenario was saved after that (revision ${revision}); saving them will ask you which version to keep.`;
}

// The words for each save state.
function saveLabel(state: CanvasState) {
  if (state.status === "saving") return "Saving…";
  return state.dirty ? "Unsaved changes" : "Graph saved";
}

// A notice of the canvas: a full-width strip that opens under the top bar.
function CanvasNotice(props: Readonly<ComponentProps<typeof Notice>>) {
  return (
    <div className="grid grid-rows-[1fr] border-b bg-card duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] motion-safe:transition-[grid-template-rows] motion-safe:starting:grid-rows-[0fr]">
      <div className="min-h-0 overflow-hidden">
        <Notice {...props} className="px-4 py-2" />
      </div>
    </div>
  );
}

// Announces the save state to screen readers. It is hidden on screen because the save button already shows it.
function SaveStatus({ state }: Readonly<{ state: CanvasState }>) {
  return (
    <output className="sr-only">
      <span>{saveLabel(state)}</span>{" "}
      <span>{`Revision ${state.revision}`}</span>
    </output>
  );
}

// Icon and text of the save button: Saving…, Save (there are changes) or Saved.
function SaveButtonContent({
  saving,
  dirty,
}: Readonly<{ saving: boolean; dirty: boolean }>) {
  if (saving) {
    return (
      <>
        <Spinner data-icon="inline-start" />
        Saving…
      </>
    );
  }
  if (dirty) {
    return (
      <>
        <SaveIcon data-icon="inline-start" />
        Save
      </>
    );
  }
  return (
    <>
      <CheckIcon data-icon="inline-start" />
      Saved
    </>
  );
}

// The label a port shows: the contract's, or its name when the profile no longer has it.
function portLabel(
  node: ComponentNodeModel | undefined,
  port: string,
  contractsByType: Map<string, ComponentTypeContractDTO>,
) {
  return portLabelOf(
    node?.data.type,
    node?.data.profile,
    port,
    contractsByType,
  );
}

// The error of one arrow: the contract check done here, so a profile change shows at once,
// or else the backend's issue from the last save (for example, a cycle).
function edgeIssue(
  edge: Edge,
  source: ComponentNodeModel | undefined,
  target: ComponentNodeModel | undefined,
  issues: ValidationIssueDTO[],
  contractsByType: Map<string, ComponentTypeContractDTO>,
  capabilitiesByNode: Map<string, string[] | null>,
) {
  const local =
    source && target
      ? connectionIssue(
          source,
          edge.sourceHandle ?? "",
          target,
          contractsByType,
          capabilitiesByNode,
        )
      : null;
  return (
    local ??
    issues.find(
      (issue) =>
        issue.target.kind === "CONNECTION" && issue.target.key === edge.id,
    )?.message ??
    null
  );
}

// The arrows as they are drawn: in the direction their messages travel, and dashed red when they have an error.
function toDisplayedEdges(
  edges: Edge[],
  nodes: ComponentNodeModel[],
  issues: ValidationIssueDTO[],
  contractsByType: Map<string, ComponentTypeContractDTO>,
  capabilitiesByNode: Map<string, string[] | null>,
): WireEdge[] {
  const byKey = new Map(nodes.map((node) => [node.id, node]));
  return edges.map((edge) => {
    const source = byKey.get(edge.source);
    const target = byKey.get(edge.target);
    const port = edge.sourceHandle ?? "";
    const label = portLabel(source, port, contractsByType);
    const issue = edgeIssue(
      edge,
      source,
      target,
      issues,
      contractsByType,
      capabilitiesByNode,
    );
    const reversed = readsFromTarget(source?.data.type, port);
    return {
      ...edge,
      type: "wire",
      targetHandle:
        reversed && target?.data.type === "RABBITMQ" ? READERS_HANDLE : null,
      ariaLabel: `${source?.data.name} ${label} ${target?.data.name}${issue ? ", not allowed" : ""}`,
      data: {
        portLabel: label,
        reversed,
        broken: issue !== null,
      },
    };
  });
}

// The arrows that leave from or reach one node, as the inspector lists them.
function nodeConnections(
  key: string,
  nodes: ComponentNodeModel[],
  edges: Edge[],
  issues: ValidationIssueDTO[],
  contractsByType: Map<string, ComponentTypeContractDTO>,
  capabilitiesByNode: Map<string, string[] | null>,
): NodeConnection[] {
  const byKey = new Map(nodes.map((node) => [node.id, node]));
  return edges
    .filter((edge) => edge.source === key || edge.target === key)
    .map((edge) => {
      const source = byKey.get(edge.source);
      const target = byKey.get(edge.target);
      const port = edge.sourceHandle ?? "";
      const outgoing = edge.source === key;
      return {
        id: edge.id,
        outgoing,
        label: portLabel(source, port, contractsByType),
        other: (outgoing ? target : source)?.data.name ?? "",
        issue: edgeIssue(
          edge,
          source,
          target,
          issues,
          contractsByType,
          capabilitiesByNode,
        ),
      };
    });
}

type DisplayedNodeCache = {
  byNode: WeakMap<ComponentNodeModel, DisplayedNode>;
  byData: WeakMap<
    ComponentNodeModel["data"],
    { ariaLabel: string; data: DisplayedNode["data"] }
  >;
};

// The nodes as they are drawn: each one gets its template name, its issues and its ports.
// Only for drawing; the state keeps the data as the backend sends it.
function toDisplayed(
  nodes: ComponentNodeModel[],
  edges: Edge[],
  issues: ValidationIssueDTO[],
  templatesByKey: Map<string, ComponentTemplateDTO>,
  contractsByType: Map<string, ComponentTypeContractDTO>,
  workload: WorkloadDTO | null,
  cache?: DisplayedNodeCache,
): DisplayedNode[] {
  const byNode = new Map<string, ValidationIssueDTO[]>();
  for (const issue of issues) {
    if (issue.target.kind === "COMPONENT" && issue.target.key) {
      byNode.set(issue.target.key, [
        ...(byNode.get(issue.target.key) ?? []),
        issue,
      ]);
    }
  }
  const outgoingByNode = new Map<string, string[]>();
  for (const edge of edges) {
    const list = outgoingByNode.get(edge.source);
    const port = edge.sourceHandle ?? "";
    if (list) list.push(port);
    else outgoingByNode.set(edge.source, [port]);
  }
  return nodes.map((node) => {
    const cachedNode = cache?.byNode.get(node);
    if (cachedNode) return cachedNode;
    let computed = cache?.byData.get(node.data);
    if (!computed) {
      const templateName =
        templatesByKey.get(node.data.templateKey)?.name ??
        formatComponentType(node.data.type);
      const nodeIssues = byNode.get(node.id) ?? [];
      const outgoingPorts = outgoingByNode.get(node.id) ?? [];
      const ports = nodePorts(
        node.data.type,
        node.data.profile,
        outgoingPorts,
        contractsByType,
      );
      const load =
        workload?.targetKey === node.id
          ? `, receives the load at ${loadLabel(workload)}`
          : "";
      computed = {
        ariaLabel: `${node.data.name}, ${templateName}${load}`,
        data: {
          ...node.data,
          ...configurationOf(node.data, contractsByType),
          templateName,
          errorCount: nodeIssues.filter((issue) => issue.severity === "ERROR")
            .length,
          warningCount: nodeIssues.filter(
            (issue) => issue.severity === "WARNING",
          ).length,
          issueFields: nodeIssues.flatMap((issue) =>
            issue.severity === "ERROR" && issue.field ? [issue.field] : [],
          ),
          ports,
        },
      };
      cache?.byData.set(node.data, computed);
    }
    const displayedNode: DisplayedNode = {
      ...node,
      ariaLabel: computed.ariaLabel,
      data: computed.data,
    };
    cache?.byNode.set(node, displayedNode);
    return displayedNode;
  });
}

// Where each issue is, in words, and the node to select for it: a connection points to the node
// its arrow leaves from, and an issue of the scenario or of a removed node to none.
function locateIssues(
  issues: ValidationIssueDTO[],
  nodes: ComponentNodeModel[],
  edges: Edge[],
): LocatedIssue[] {
  const names = new Map(nodes.map((node) => [node.id, node.data.name]));
  return issues.map((issue) => {
    const { kind, key } = issue.target;
    const edge =
      kind === "CONNECTION"
        ? edges.find((candidate) => candidate.id === key)
        : undefined;
    if (edge) {
      return {
        issue,
        where: `${names.get(edge.source)} → ${names.get(edge.target)}`,
        nodeKey: edge.source,
      };
    }
    if (kind === "COMPONENT" && key && names.has(key)) {
      return { issue, where: names.get(key) ?? "", nodeKey: key };
    }
    if (kind === "WORKLOAD") {
      return { issue, where: "Load", nodeKey: null, load: true };
    }
    return { issue, where: "Scenario", nodeKey: null };
  });
}

// The whole scenario editor: top bar, component list, canvas and side panel.
function Editor({
  project,
  scenario,
  graph,
  templates,
  contracts,
  workloadProfiles,
  execution: initialExecution,
  userId,
  switcher,
}: Readonly<ScenarioCanvasProps>) {
  // The graph state lives in the reducer; every change goes through dispatch.
  const [state, dispatch] = useReducer(graphReducer, graph, toCanvasState);
  // Tracks the last server-confirmed graph so Duplicate checks disabled templates and building height accurately.
  const [savedGraph, setSavedGraph] = useState<ScenarioGraphDTO>(graph);
  // React Flow helpers: screen-to-board coordinates and viewport clamping/framing.
  const {
    screenToFlowPosition,
    flowToScreenPosition,
    getViewport,
    setViewport,
  } = useReactFlow();
  // Screen state that is not part of the graph.
  const area = useRef<HTMLDivElement>(null);
  const inspectorRef = useRef<HTMLElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const focusInspectorOnOpenRef = useRef(false);
  const restoreFocusOnCloseRef = useRef(false);
  const wasPanelOpenRef = useRef(false);
  const [resolving, setResolving] = useState(false);
  const [dragging, setDragging] = useState(false);
  // Whether the load and its cable are selected. They are drawn from the scenario's load, so the graph does not
  // hold it.
  const [picked, setPicked] = useState({ node: false, cable: false });
  // What the side panel shows when nothing is selected.
  const [panel, setPanel] = useState<"details" | "issues" | "load" | null>(
    null,
  );
  // Templates by key for palette/display, and contracts by type so disabled templates still work.
  const templatesByKey = useMemo(
    () => new Map(templates.map((template) => [template.key, template])),
    [templates],
  );
  const contractsByType = useMemo(
    () => new Map(contracts.map((contract) => [contract.type, contract])),
    [contracts],
  );
  const full = state.nodes.length >= MAX_COMPONENTS;
  const saving = state.status === "saving" || resolving;
  const projectId = String(project.id);
  const scenarioId = String(scenario.id);
  const location = useLocation();
  const navigate = useNavigate();

  const draggingLoadRef = useRef(false);
  const draggingNode =
    draggingLoadRef.current || state.nodes.some((node) => node.dragging);

  // Unsaved work kept in this browser, per account and scenario.
  const draft = useGraphDraft(
    userId === undefined ? null : draftKey(userId, scenario.id),
    state,
    draggingNode,
  );
  const pendingDraft = draft.pending;

  function restoreDraft() {
    if (!pendingDraft) return;
    dispatch({ type: "restored", draft: pendingDraft });
    draft.take();
  }

  const experiment = useExecution(projectId, scenarioId, initialExecution);
  // An experiment holds the scenario from the reservation until its cleanup ends (#86).
  const readOnly = experiment.active;
  // Why the scenario is still held after a backend restart, or while the cleanup does not succeed.
  const interrupted =
    experiment.active && experiment.execution?.interruptedPhase
      ? experiment.execution.interruptedPhase
      : null;
  const failedCleanup =
    experiment.active && (experiment.execution?.cleanupFailures ?? 0) > 0
      ? experiment.execution
      : null;

  const workloadTargetKey = state.workload?.targetKey ?? null;
  const workloadRate = state.workload?.parameters.requestsPerSecond;
  const displayedCache = useMemo<DisplayedNodeCache>(
    () => ({ byNode: new WeakMap(), byData: new WeakMap() }),
    [
      state.edges,
      state.issues,
      templatesByKey,
      contractsByType,
      workloadTargetKey,
      workloadRate,
    ],
  );
  const displayed = useMemo(
    () =>
      toDisplayed(
        state.nodes,
        state.edges,
        state.issues,
        templatesByKey,
        contractsByType,
        state.workload,
        displayedCache,
      ),
    [
      state.nodes,
      state.edges,
      state.issues,
      templatesByKey,
      contractsByType,
      state.workload,
      displayedCache,
    ],
  );

  // Position and selection changes keep every node's id and data reference intact, so
  // capability and edge derivations stay stable during 60 FPS drags.
  const topologyNodesRef = useRef(state.nodes);
  if (
    topologyNodesRef.current.length !== state.nodes.length ||
    topologyNodesRef.current.some(
      (prev, i) =>
        prev.id !== state.nodes[i].id || prev.data !== state.nodes[i].data,
    )
  ) {
    topologyNodesRef.current = state.nodes;
  }
  const topologyNodes = topologyNodesRef.current;

  const capabilitiesByNode = useMemo(
    () => offeredCapabilitiesMap(topologyNodes, state.edges, contractsByType),
    [topologyNodes, state.edges, contractsByType],
  );
  const displayedEdges = useMemo(
    () =>
      toDisplayedEdges(
        state.edges,
        topologyNodes,
        state.issues,
        contractsByType,
        capabilitiesByNode,
      ),
    [
      state.edges,
      topologyNodes,
      state.issues,
      contractsByType,
      capabilitiesByNode,
    ],
  );

  const drawnNodes: CanvasNode[] = useMemo(
    () =>
      state.workload
        ? [
            ...displayed,
            {
              ...toLoadNode(state.workload, displayed, state.issues),
              selected: picked.node,
            },
          ]
        : displayed,
    [state.workload, displayed, state.issues, picked.node],
  );
  const drawnEdges = useMemo(
    () =>
      state.workload
        ? [
            ...displayedEdges,
            ...toLoadEdge(state.workload, displayed).map((edge) => ({
              ...edge,
              selected: picked.cable,
            })),
          ]
        : displayedEdges,
    [state.workload, displayedEdges, displayed, picked.cable],
  );

  // Where an arrow may be dropped: on another node that offers what the port accepts,
  // and only once per port and target.
  function canConnect(connection: Connection | Edge) {
    const source = state.nodes.find((node) => node.id === connection.source);
    const target = state.nodes.find((node) => node.id === connection.target);
    if (connection.source === LOAD_ID) {
      const profile = workloadProfiles.find(
        ({ name }) => name === state.workload?.profile,
      );
      return (
        target !== undefined &&
        target.id !== state.workload?.targetKey &&
        receivesLoad(
          target,
          profile?.requires ?? [],
          contractsByType,
          capabilitiesByNode,
        )
      );
    }
    const port = connection.sourceHandle;
    if (!source || !target || !port || source === target) return false;
    const id = connectionId({
      sourceKey: source.id,
      port,
      targetKey: target.id,
    });
    return (
      !state.edges.some((edge) => edge.id === id) &&
      connectionIssue(
        source,
        port,
        target,
        contractsByType,
        capabilitiesByNode,
      ) === null
    );
  }

  // The side panel shows the selected node, the scenario details, the issues or the load.
  const selected = state.nodes.find((node) => node.selected);
  const loadSelected = !selected && picked.node && state.workload !== null;
  // Without a load, its panel explains what it is for.
  const loadOpen = loadSelected || (!selected && panel === "load");
  const panelOpen = Boolean(selected) || loadSelected || panel !== null;
  const padding = useMemo(() => framePadding(panelOpen), [panelOpen]);
  const { minZoom, centreOn, fitToBoard } = useBoardViewport(padding);
  const errorCount = state.issues.filter(
    (issue) => issue.severity === "ERROR",
  ).length;

  // Selecting a component replaces the details or the issues in the side panel and clears any stale header trigger.
  useEffect(() => {
    if (selected) {
      setPanel(null);
      returnFocusRef.current = null;
    }
  }, [selected]);
  useEffect(() => {
    if (loadSelected) setPanel(null);
  }, [loadSelected]);

  // Move focus into the side panel only when opened from a header button and without stealing
  // focus from an auto-focused field (such as ScenarioDetails). On close or node deletion,
  // restore focus so it never falls orphaned onto document.body.
  useEffect(() => {
    const wasOpen = wasPanelOpenRef.current;
    wasPanelOpenRef.current = panelOpen;
    if (!panelOpen) {
      // The first run can come after a press that already chose where the focus returns.
      if (!wasOpen) return;
      if (
        restoreFocusOnCloseRef.current ||
        document.activeElement === document.body
      ) {
        restoreFocusOnCloseRef.current = false;
        const target = returnFocusRef.current;
        returnFocusRef.current = null;
        if (target && target.isConnected) {
          target.focus();
        } else {
          area.current?.focus();
        }
      } else {
        restoreFocusOnCloseRef.current = false;
        returnFocusRef.current = null;
      }
      return;
    }
    if (focusInspectorOnOpenRef.current) {
      focusInspectorOnOpenRef.current = false;
      const aside = inspectorRef.current;
      if (aside && !aside.contains(document.activeElement)) {
        aside.focus();
      }
      if (
        typeof window !== "undefined" &&
        window.matchMedia?.("(max-width: 1023px)").matches
      ) {
        aside?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
      }
    }
  }, [panelOpen, panel, loadOpen]);

  // Opens the details or the issues in the side panel, or closes them when already open.
  function togglePanel(
    next: "details" | "issues" | "load",
    trigger?: HTMLElement | null,
  ) {
    const closing =
      next === "load" ? loadOpen : panel === next && !selected && !loadSelected;
    if (closing) {
      closeInspector();
      return;
    }
    if (trigger) {
      returnFocusRef.current = trigger;
    } else if (document.activeElement instanceof HTMLElement) {
      returnFocusRef.current = document.activeElement;
    }
    focusInspectorOnOpenRef.current = true;
    if (next === "load" && state.workload) {
      select(LOAD_ID);
      return;
    }
    select(null);
    setPanel(next);
  }

  // Closes any open inspector panel (via Escape or Close button) and restores focus safely.
  function closeInspector() {
    const pressed = selected?.id ?? (loadSelected ? LOAD_ID : null);
    if (pressed) {
      const nodeEl = area.current?.querySelector<HTMLElement>(
        `.react-flow__node[data-id="${CSS.escape(pressed)}"]`,
      );
      returnFocusRef.current = nodeEl ?? null;
    }
    restoreFocusOnCloseRef.current = true;
    focusInspectorOnOpenRef.current = false;
    select(null);
    setPanel(null);
  }

  // Ensures deleting the inspected component restores focus to the canvas rather than document.body.
  function dispatchFromInspector(action: Parameters<typeof dispatch>[0]) {
    if (action.type === "removed" || action.type === "workloadRemoved") {
      returnFocusRef.current = null;
      restoreFocusOnCloseRef.current = true;
    }
    if (action.type === "workloadRemoved") {
      setPicked({ node: false, cable: false });
    }
    dispatch(action);
  }

  // Selects one node, or none with null, the same way a click on the canvas does.
  function select(key: string | null) {
    setPicked({ node: key === LOAD_ID, cable: false });
    dispatch({
      type: "nodesChanged",
      changes: state.nodes.map((node) => ({
        type: "select",
        id: node.id,
        selected: node.id === key,
      })),
    });
  }

  // Picking an issue selects its node and centres the view on it.
  function locate(key: string) {
    select(key);
    void fitToBoard({ nodes: [{ id: key }], padding: framePadding(true) });
  }

  // Moves the view until a piece is clear of the edges and of the inspector, which floats over the canvas.
  function uncover({ x, y }: { x: number; y: number }) {
    const stage = area.current?.getBoundingClientRect();
    if (!stage) return;
    const start = flowToScreenPosition({ x, y });
    const end = flowToScreenPosition({
      x: x + NODE_WIDTH,
      y: y + NODE_HEIGHT,
    });
    const right = stage.right - (isWide() ? INSPECTOR_ROOM : 0);
    const hidden = {
      x: Math.max(0, end.x - right) || Math.min(0, start.x - stage.left),
      y:
        Math.max(0, end.y - stage.bottom + FRAME.left) ||
        Math.min(0, start.y - stage.top - FRAME.top),
    };
    if (!hidden.x && !hidden.y) return;
    const viewport = getViewport();
    void setViewport(
      {
        ...viewport,
        x: viewport.x - hidden.x,
        y: viewport.y - hidden.y,
      },
      {
        duration: window.matchMedia?.("(prefers-reduced-motion: reduce)")
          .matches
          ? 0
          : 200,
      },
    );
  }

  // A new piece takes the nearest free place, which can be out of sight.
  const addedKey = useRef<string | null>(null);
  const addedPlace =
    addedKey.current === LOAD_ID
      ? state.workload?.position
      : state.nodes.find(({ id }) => id === addedKey.current)?.position;
  useEffect(() => {
    if (!addedKey.current || !addedPlace) return;
    addedKey.current = null;
    uncover(addedPlace);
  });

  // React Flow reports what happens to every piece. The load is not a component, so its changes go to the
  // scenario's load. While read-only only selecting and measuring go through, so a piece can still be inspected.
  function changeNodes(changes: NodeChange<CanvasNode>[]) {
    const allowed = readOnly
      ? changes.filter(({ type }) => type === "select" || type === "dimensions")
      : changes;
    const ofLoad = (change: NodeChange<CanvasNode>) =>
      "id" in change && change.id === LOAD_ID;
    for (const change of allowed.filter(ofLoad)) {
      if (change.type === "select") {
        setPicked((current) => ({ ...current, node: change.selected }));
      } else if (change.type === "position") {
        draggingLoadRef.current = Boolean(change.dragging);
        if (change.position) {
          dispatch({ type: "workloadMoved", position: change.position });
        }
      } else if (change.type === "remove") {
        draggingLoadRef.current = false;
        setPicked({ node: false, cable: false });
        dispatch({ type: "workloadRemoved" });
      }
    }
    const rest = allowed.filter((change) => !ofLoad(change));
    if (rest.length > 0) {
      dispatch({
        type: "nodesChanged",
        changes: rest as NodeChange<ComponentNodeModel>[],
      });
    }
  }

  // The same for the cables: removing the load's leaves it without a target.
  function changeEdges(changes: EdgeChange<WireEdge>[]) {
    const allowed = readOnly
      ? changes.filter(({ type }) => type === "select")
      : changes;
    const ofLoad = (change: EdgeChange<WireEdge>) =>
      "id" in change && change.id === LOAD_ID;
    for (const change of allowed.filter(ofLoad)) {
      if (change.type === "select") {
        setPicked((current) => ({ ...current, cable: change.selected }));
      } else if (change.type === "remove") {
        setPicked((current) => ({ ...current, cable: false }));
        dispatch({ type: "workloadTargetChanged", targetKey: null });
      }
    }
    const rest = allowed.filter((change) => !ofLoad(change));
    if (rest.length > 0) dispatch({ type: "edgesChanged", changes: rest });
  }

  function connect({ source, sourceHandle, target }: Connection) {
    if (readOnly) return;
    if (source === LOAD_ID) {
      dispatch({ type: "workloadTargetChanged", targetKey: target });
      return;
    }
    dispatch({
      type: "connected",
      connection: {
        sourceKey: source,
        port: sourceHandle ?? "",
        targetKey: target,
      },
    });
  }

  // Where a new piece goes: in the middle of the canvas, or where it was dropped.
  function boardPoint(point?: { x: number; y: number }) {
    const rect = area.current!.getBoundingClientRect();
    const { x, y } = screenToFlowPosition(
      point ?? {
        x: rect.left + rect.width / 2 - NODE_WIDTH / 2,
        y: rect.top + rect.height / 2 - STAGE_HEIGHT / 2,
      },
    );
    return { x: Math.round(x), y: Math.round(y) };
  }

  function add(
    template: ComponentTemplateDTO,
    point?: { x: number; y: number },
  ) {
    setPicked({ node: false, cable: false });
    addedKey.current = crypto.randomUUID();
    dispatch({
      type: "added",
      key: addedKey.current,
      template,
      position: boardPoint(point),
    });
  }

  // The load is added like a component: it starts selected, so its panel opens to choose who receives it.
  function addLoad(point?: { x: number; y: number }) {
    const [profile] = workloadProfiles;
    if (!profile || readOnly || state.workload) return;
    addedKey.current = LOAD_ID;
    dispatch({
      type: "workloadAdded",
      profile,
      seed: randomSeed(profile.seed.max),
      position: boardPoint(point),
    });
    select(LOAD_ID);
  }

  // A template dropped from the component list: the list put its key in the drag data.
  function drop(event: DragEvent) {
    const key = event.dataTransfer.getData(TEMPLATE_MIME);
    const template = templatesByKey.get(key);
    setDragging(false);
    if (key === LOAD_ID) {
      event.preventDefault();
      addLoad({ x: event.clientX, y: event.clientY });
      return;
    }
    if (!template || full || readOnly) return;
    event.preventDefault();
    add(template, { x: event.clientX, y: event.clientY });
  }

  // Sends the whole graph with the expected revision and returns the saved graph, or null when it
  // was not saved. A 409 means another tab saved first, or that an experiment now holds the scenario.
  async function save(revision = state.revision) {
    dispatch({ type: "saveStarted" });
    try {
      const saved = await saveGraph(
        projectId,
        scenarioId,
        toSaveGraph(state.nodes, state.edges, revision, state.workload),
      );
      setSavedGraph(saved);
      dispatch({ type: "saved", graph: saved });
      return saved;
    } catch (error) {
      if (error instanceof HttpError && error.status === 409) {
        if (await reservedElsewhere()) {
          // The effect below keeps the work in the draft and shows what the experiment uses.
          dispatch({ type: "saveFailed", message: error.message });
        } else {
          dispatch({ type: "conflicted", message: error.message });
        }
      } else if (error instanceof HttpError && error.status === 401) {
        // The session could not be renewed: the draft keeps the work until the user signs in again.
        dispatch({ type: "expired" });
      } else {
        dispatch({ type: "saveFailed", message: errorMessage(error) });
      }
      return null;
    }
  }

  // After a 409, asks whether an experiment started from another tab or session now holds the scenario.
  async function reservedElsewhere() {
    try {
      const latest = await experiment.refresh();
      return latest !== null && latest.phase !== "RELEASED";
    } catch {
      return false;
    }
  }

  // Another tab or session reserved the scenario while this one had unsaved work: the work goes to
  // the browser draft, offered back once the scenario is editable, and the canvas shows the saved
  // graph the experiment uses.
  const current = useRef(state);
  current.current = state;
  useEffect(() => {
    if (!readOnly || !current.current.dirty) return;
    draft.keep(toDraft(current.current));
    getGraph(projectId, scenarioId).then(
      (latest) => {
        setSavedGraph(latest);
        dispatch({ type: "reloaded", graph: latest });
      },
      (error) => dispatch({ type: "saveFailed", message: errorMessage(error) }),
    );
    // Runs only when the lock starts; the ref carries the state of that moment.
  }, [readOnly]);

  // Run saves pending changes first and runs exactly the revision the server confirmed (ADR 0004).
  async function run() {
    let revision = state.revision;
    if (state.dirty) {
      const saved = await save();
      if (!saved) return;
      // The server validated the saved revision: its errors stay on screen and block Run.
      if (saved.issues.some((issue) => issue.severity === "ERROR")) return;
      revision = saved.revision;
    }
    const error = await experiment.run(revision);
    if (!error)
      void navigate(`/projects/${projectId}/scenarios/${scenarioId}/live`);
    if (!(error instanceof HttpError) || error.status !== 409) return;
    if (await reservedElsewhere()) return;
    // Another tab saved a newer revision. This tab shows it and never runs it without a new click.
    try {
      const latest = await getGraph(projectId, scenarioId);
      if (latest.revision === revision) return;
      setSavedGraph(latest);
      dispatch({ type: "reloaded", graph: latest });
      experiment.showError(
        `Another tab saved revision ${latest.revision}, so revision ${revision} did not run. The canvas now shows revision ${latest.revision}: check it and press Run again.`,
      );
    } catch {
      // The backend's message already explains the conflict.
    }
  }

  // Run saves first, so it waits only for a save in flight, for a conflict or session to be
  // resolved, and for the saved scenario's errors to be fixed.
  let runBlocker: string | null = null;
  if (saving) {
    runBlocker = "Saving your changes";
  } else if (state.status === "conflict") {
    runBlocker = "Resolve the save conflict first";
  } else if (state.status === "expired") {
    runBlocker = "Sign in again first";
  } else if (!state.dirty && errorCount > 0) {
    runBlocker = "Fix the errors first: they block Run";
  }

  const canSave =
    state.dirty &&
    !readOnly &&
    !saving &&
    state.status !== "conflict" &&
    state.status !== "expired";
  // ⌘S / Ctrl S saves. The ref always points to the current save, so the listener is added only once.
  const saveShortcut = useRef<() => void>(() => {});
  saveShortcut.current = () => {
    if (canSave) void save();
  };
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        saveShortcut.current();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // After a conflict: reload the saved graph, or save the local one over it with the new revision.
  async function resolve(keepMine: boolean) {
    setResolving(true);
    try {
      const latest = await getGraph(projectId, scenarioId);
      if (keepMine) {
        await save(latest.revision);
      } else {
        // The discarded version stays in the browser and is offered back, so nothing is lost for good.
        draft.keep(toDraft(state));
        setSavedGraph(latest);
        dispatch({ type: "reloaded", graph: latest });
      }
    } catch (error) {
      dispatch({ type: "saveFailed", message: errorMessage(error) });
    } finally {
      setResolving(false);
    }
  }

  return (
    <div className="flex min-h-svh flex-col bg-background lg:h-svh">
      {/* Top bar: logo, breadcrumb, issues, details and save. */}
      <ScenarioBar
        project={project}
        scenario={scenario}
        switcher={switcher}
        view="design"
        live={experiment.active}
        note={
          readOnly && (
            <p
              title="Stop the experiment to edit the scenario"
              className="enter-soft flex shrink-0 items-center gap-1.5 type-small text-muted-foreground"
            >
              <LockIcon aria-hidden="true" className="size-3.5" />
              Read-only
            </p>
          )
        }
      >
        <div className="ml-auto flex flex-wrap items-center gap-1.5 sm:flex-nowrap sm:gap-2">
          {state.issues.length > 0 && (
            <Button
              type="button"
              variant="ghost"
              aria-pressed={panel === "issues" && !selected}
              onClick={(event) => togglePanel("issues", event.currentTarget)}
              aria-label={`${
                state.issues.length === 1
                  ? "1 issue"
                  : `${state.issues.length} issues`
              }${state.dirty ? ", from the last save" : ""}`}
              title={
                state.dirty
                  ? "Issues from the last save; save to check your changes"
                  : "Show the issues"
              }
              className={`font-mono tabular-nums aria-pressed:bg-accent dark:aria-pressed:bg-accent ${
                errorCount > 0
                  ? "text-destructive pointer-fine:hover:text-destructive"
                  : "text-degraded-text pointer-fine:hover:text-degraded-text"
              } ${state.dirty ? "opacity-60" : ""}`}
            >
              {errorCount > 0 ? (
                <CircleXIcon data-icon="inline-start" />
              ) : (
                <TriangleAlertIcon data-icon="inline-start" />
              )}
              {state.issues.length}
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            aria-pressed={panel === "details" && !selected}
            onClick={(event) => togglePanel("details", event.currentTarget)}
            aria-label="Details"
            title="Scenario details"
            size="icon"
            className="text-muted-foreground aria-pressed:bg-accent aria-pressed:text-foreground dark:aria-pressed:bg-accent"
          >
            <InfoIcon />
          </Button>
          <CloneScenarioTrigger
            mode="duplicate"
            sourceProject={project}
            sourceScenario={scenario}
            sourceComponentCount={savedGraph.components.length}
            disabledTemplates={disabledTemplateNames(savedGraph, templates)}
            signedIn
            returnTo={`/projects/${project.id}/scenarios/${scenario.id}`}
            hasUnsavedChanges={state.dirty}
            variant="ghost"
            compact
            className="text-muted-foreground pointer-fine:hover:text-foreground"
          />
          <SaveStatus state={state} />
          <Button
            type="button"
            variant={state.dirty ? "default" : "ghost"}
            onClick={() => save()}
            disabled={!canSave}
            aria-keyshortcuts="Meta+S Control+S"
            title={`Save the graph (${isMac ? "⌘S" : "Ctrl S"})`}
            className="min-w-20 px-3"
          >
            <SaveButtonContent saving={saving} dirty={state.dirty} />
          </Button>
          <RunButton
            active={experiment.active}
            stopping={experiment.stopping}
            retryCleanup={experiment.retryCleanup}
            pending={experiment.pending}
            blockedBy={runBlocker}
            unsaved={state.dirty}
            onRun={() => void run()}
            onStop={experiment.stop}
          />
        </div>
      </ScenarioBar>

      {/* Under the top bar: what needs attention. It pushes the canvas down instead of covering it. */}
      <div className="shrink-0">
        {pendingDraft && (
          <CanvasNotice
            icon={HistoryIcon}
            tone="quiet"
            title="You have unsaved changes from earlier"
            detail={draftDescription(pendingDraft, state.revision)}
            actions={
              <>
                <NoticeAction onClick={restoreDraft} disabled={readOnly}>
                  Restore
                </NoticeAction>
                <NoticeAction onClick={draft.discard}>Discard</NoticeAction>
              </>
            }
          />
        )}
        {state.status === "expired" && (
          <CanvasNotice
            title="Your session has expired"
            detail="Your changes are kept in this browser."
            actions={
              <Link
                to={`/login?${new URLSearchParams({ redirectTo: location.pathname })}`}
                className={cn(
                  buttonVariants({ variant: "link" }),
                  noticeAction,
                )}
              >
                Sign in again
              </Link>
            }
          />
        )}
        {interrupted && (
          <CanvasNotice
            tone="quiet"
            title={`The backend restarted while this experiment was ${interruptedDoing[interrupted]}`}
            detail="Its containers are being removed. Run unlocks when that ends."
          />
        )}
        {failedCleanup && (
          <CanvasNotice
            icon={CircleXIcon}
            title={
              failedCleanup.cleanupRetryNeeded
                ? "The cleanup could not finish"
                : "The cleanup failed, trying again"
            }
            detail={
              <>
                {failedCleanup.cleanupError}{" "}
                {failedCleanup.cleanupRetryNeeded &&
                  "Fix the cause in Docker and press Retry cleanup."}
              </>
            }
          />
        )}
        {experiment.error && (
          <CanvasNotice
            title={
              experiment.active
                ? "Could not stop the experiment"
                : "Could not run the scenario"
            }
            detail={experiment.error}
            onDismiss={experiment.dismissError}
          />
        )}
        {state.status === "failed" && (
          <CanvasNotice
            title="Could not save the graph"
            detail={`${state.error} Your changes are still here.`}
          />
        )}
        {state.status === "conflict" && (
          <CanvasNotice
            title="This scenario was saved somewhere else"
            detail="Your changes are still here."
            actions={
              <>
                <NoticeAction
                  disabled={resolving}
                  onClick={() => resolve(false)}
                >
                  Load that version
                </NoticeAction>
                <NoticeAction
                  disabled={resolving}
                  onClick={() => resolve(true)}
                >
                  Save mine over it
                </NoticeAction>
              </>
            }
          />
        )}
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col">
        <div className="relative flex min-h-0 flex-col max-lg:h-[70svh] lg:flex-1">
          {/* The canvas takes all the room. The wrapper receives templates dragged from the list. */}
          <div
            ref={area}
            tabIndex={-1}
            onDragOver={(event) => {
              if (
                !readOnly &&
                event.dataTransfer.types.includes(TEMPLATE_MIME)
              ) {
                event.preventDefault();
                event.dataTransfer.dropEffect = "copy";
                if (!dragging) setDragging(true);
              }
            }}
            onDragLeave={(event) => {
              if (
                !event.currentTarget.contains(
                  event.relatedTarget as Node | null,
                )
              ) {
                setDragging(false);
              }
            }}
            onDrop={drop}
            className="relative min-h-0 flex-1 outline-none"
          >
            {/* Controlled React Flow: it reports moves, selections and deletions through onNodesChange,
              and the reducer decides. The extents and zoom limits keep everything on the board. */}
            <ReactFlow
              nodes={drawnNodes}
              edges={drawnEdges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              onNodeClick={(_, node) => uncover(node.position)}
              onNodesChange={changeNodes}
              onEdgesChange={changeEdges}
              nodesDraggable={!readOnly}
              nodesConnectable={!readOnly}
              onConnect={connect}
              isValidConnection={canConnect}
              connectionLineComponent={DraggedCable}
              deleteKeyCode={readOnly ? null : DELETE_KEYS}
              nodeExtent={BOARD_EXTENT}
              translateExtent={VIEW_EXTENT}
              minZoom={minZoom}
              maxZoom={1.5}
              attributionPosition="bottom-right"
              onInit={() => fitToBoard()}
              style={FLOW_THEME}
              aria-label="Scenario graph"
            >
              <Background
                variant={BackgroundVariant.Dots}
                gap={32}
                size={1.5}
              />
              <CanvasZoom onFit={() => void fitToBoard()} />
              <BoardEdge />
              <BoardMap
                nodes={drawnNodes}
                onMove={centreOn}
                className="mb-16!"
              />
            </ReactFlow>

            {/* Overlays: drop zone and empty state. */}
            {dragging && (
              <div className="pointer-events-none absolute inset-2 grid place-items-center rounded-xl border-2 border-dashed border-foreground/35 bg-foreground/[0.03]">
                <p className="rounded-md bg-card px-3 py-1.5 text-sm font-medium">
                  Drop to add it here
                </p>
              </div>
            )}

            {drawnNodes.length === 0 && !dragging && (
              <div className="pointer-events-none absolute inset-0 grid place-items-center p-6">
                <div className="flex max-w-80 flex-col items-center gap-1.5 rounded-xl border border-dashed border-input bg-background/80 px-6 py-5 text-center">
                  <h2 className="text-sm font-semibold">No components yet</h2>
                  <p className="type-small text-muted-foreground">
                    Click a piece above, or drag it here.
                  </p>
                </div>
              </div>
            )}
          </div>

          <ComponentPalette
            templates={templates}
            count={state.nodes.length}
            readOnly={readOnly}
            loadAdded={state.workload !== null}
            loadOpen={loadOpen}
            onAdd={(template) => add(template)}
            onLoad={(trigger) =>
              state.workload || readOnly || workloadProfiles.length === 0
                ? togglePanel("load", trigger)
                : addLoad()
            }
            className={
              panelOpen ? "lg:max-[1360px]:right-[21.5rem]" : undefined
            }
          />
        </div>

        {/* Floating on the right: the selected node's configuration, the issues, the details or the load. */}
        {panelOpen && (
          <aside
            ref={inspectorRef}
            tabIndex={-1}
            aria-label="Inspector"
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              if (
                event.target instanceof HTMLInputElement ||
                event.target instanceof HTMLTextAreaElement
              ) {
                return;
              }
              event.preventDefault();
              closeInspector();
            }}
            className="nokey min-h-0 overflow-y-auto border-t p-4 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 lg:absolute lg:top-3 lg:right-3 lg:max-h-[calc(100%-2.25rem)] lg:w-80 lg:rounded-xl lg:border lg:bg-card lg:shadow-lg lg:shadow-black/25"
          >
            {selected && (
              <NodeInspector
                key={selected.id}
                node={selected}
                template={templatesByKey.get(selected.data.templateKey)}
                contract={contractsByType.get(selected.data.type)}
                issues={state.issues.filter(
                  (issue) =>
                    issue.target.kind === "COMPONENT" &&
                    issue.target.key === selected.id,
                )}
                connections={nodeConnections(
                  selected.id,
                  state.nodes,
                  state.edges,
                  state.issues,
                  contractsByType,
                  capabilitiesByNode,
                )}
                readOnly={readOnly}
                dispatch={dispatchFromInspector}
                onClose={closeInspector}
              />
            )}
            {!selected && !loadSelected && panel === "issues" && (
              <IssueList
                issues={locateIssues(state.issues, state.nodes, state.edges)}
                stale={state.dirty}
                onLocate={locate}
                onLocateLoad={() =>
                  state.workload ? locate(LOAD_ID) : setPanel("load")
                }
                onClose={closeInspector}
              />
            )}
            {loadOpen && (
              <WorkloadInspector
                workload={state.workload}
                profiles={workloadProfiles}
                nodes={state.nodes}
                contractsByType={contractsByType}
                capabilitiesByNode={capabilitiesByNode}
                issues={state.issues.filter(
                  (issue) => issue.target.kind === "WORKLOAD",
                )}
                readOnly={readOnly}
                dispatch={dispatchFromInspector}
                onAdd={() => addLoad()}
                onClose={closeInspector}
              />
            )}
            {!selected && !loadSelected && panel === "details" && (
              <ScenarioDetails
                scenario={scenario}
                revision={state.revision}
                readOnly={readOnly}
                onClose={closeInspector}
              />
            )}
          </aside>
        )}
      </div>
    </div>
  );
}

// React Flow's helpers (useReactFlow, useStore) only work inside its provider.
export default function ScenarioCanvas(props: Readonly<ScenarioCanvasProps>) {
  return (
    <ReactFlowProvider>
      <Editor {...props} />
    </ReactFlowProvider>
  );
}
