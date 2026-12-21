import "@xyflow/react/dist/style.css";
import {
  Background,
  BackgroundVariant,
  ControlButton,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type Edge,
  type NodeChange,
} from "@xyflow/react";
import {
  ActivityIcon,
  CheckIcon,
  CircleAlertIcon,
  CircleXIcon,
  HistoryIcon,
  GaugeIcon,
  InfoIcon,
  LockIcon,
  MaximizeIcon,
  SaveIcon,
  TriangleAlertIcon,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type DragEvent,
} from "react";
import { Link, useLocation } from "react-router";
import Logo from "~/components/logo";
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Button, buttonVariants } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import type { ComponentTemplateDTO } from "~/features/component-catalogue/model/ComponentTemplateDTO";
import type { ComponentTypeContractDTO } from "~/features/component-catalogue/model/ComponentTypeContractDTO";
import type { WorkloadProfileDTO } from "~/features/component-catalogue/model/WorkloadProfileDTO";
import { formatDateTime } from "~/features/projects/details-form-data";
import type { ProjectDTO } from "~/features/projects/model/ProjectDTO";
import type { ScenarioDTO } from "~/features/projects/model/ScenarioDTO";
import { HttpError } from "~/shared/api/api-fetch";
import { getGraph, saveGraph } from "../api/graph-service";
import type { ExecutionDTO } from "../model/ExecutionDTO";
import { backendReadings, counterReadings } from "../execution-counters";
import {
  isSendingTraffic,
  nodeView,
  type StatusView,
} from "../execution-status";
import { useExecution } from "../use-execution";
import { useExecutionMetrics } from "../use-execution-metrics";
import ExecutionActivity from "./execution-activity";
import ExecutionMetrics, {
  readPanelOpen,
  writePanelOpen,
} from "./execution-metrics";
import { ExecutionBadge } from "./execution-badge";
import { RunButton } from "./run-button";
import {
  BOARD_EXTENT,
  VIEW_EXTENT,
  CRUMB_LINK,
  FLOW_THEME,
  nodePorts,
  portLabelOf,
  toTraffic,
  useBoardViewport,
} from "../canvas-view";
import {
  connectionId,
  connectionIssue,
  offeredCapabilitiesMap,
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
import ComponentNode, { type DisplayedNode } from "./component-node";
import ComponentPalette, { TEMPLATE_MIME } from "./component-palette";
import IssueList, { type LocatedIssue } from "./issue-list";
import NodeInspector, { type NodeConnection } from "./node-inspector";
import ScenarioDetails from "./scenario-details";
import WorkloadInspector from "./workload-inspector";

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
// Tells React Flow to draw nodes of type "component" with ComponentNode.
// Defined outside the component so React Flow does not get a new object on every render.
const nodeTypes = { component: ComponentNode };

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
}

// The backend explains its errors in the ProblemDetail "detail"; anything else gets a generic message.
function errorMessage(error: unknown) {
  return error instanceof HttpError ? error.message : GENERIC_ERROR;
}

// Explains where a recovered draft comes from and whether the scenario changed since.
function draftDescription(draft: GraphDraft, revision: number) {
  const when = `Last edited ${formatDateTime(draft.savedAt)}, from revision ${draft.baseRevision}.`;
  if (draft.baseRevision === revision) return when;
  return `${when} The scenario was saved after that (revision ${revision}); saving them will ask you which version to keep.`;
}

// The words for each save state.
function saveLabel(state: CanvasState) {
  if (state.status === "saving") return "Saving…";
  return state.dirty ? "Unsaved changes" : "Graph saved";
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

// The arrows as they are drawn: labelled with the port, and dashed red when they have an error.
function toDisplayedEdges(
  edges: Edge[],
  nodes: ComponentNodeModel[],
  issues: ValidationIssueDTO[],
  contractsByType: Map<string, ComponentTypeContractDTO>,
  capabilitiesByNode: Map<string, string[] | null>,
): Edge[] {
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
    const color = issue ? "var(--destructive)" : undefined;
    return {
      ...edge,
      label,
      ariaLabel: `${source?.data.name} ${label} ${target?.data.name}${issue ? ", not allowed" : ""}`,
      markerEnd: { type: MarkerType.ArrowClosed, color },
      style: issue ? { stroke: color, strokeDasharray: "6 4" } : undefined,
      labelStyle: issue ? { fill: color } : undefined,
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

// The nodes as they are drawn: each one gets its template name, its issues and its ports.
// Only for drawing; the state keeps the data as the backend sends it.
// What the running experiment shows of each node, by node key.
type Runtime = Map<
  string,
  { view: StatusView | null; response: string | null }
>;

function toDisplayed(
  nodes: ComponentNodeModel[],
  edges: Edge[],
  issues: ValidationIssueDTO[],
  templatesByKey: Map<string, ComponentTemplateDTO>,
  contractsByType: Map<string, ComponentTypeContractDTO>,
  runtime: Runtime,
  workload: WorkloadDTO | null,
  sending: boolean,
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
  return nodes.map((node) => {
    const templateName =
      templatesByKey.get(node.data.templateKey)?.name ??
      formatComponentType(node.data.type);
    const nodeIssues = byNode.get(node.id) ?? [];
    const outgoingPorts = edges
      .filter((edge) => edge.source === node.id)
      .map((edge) => edge.sourceHandle ?? "");
    const ports = nodePorts(
      node.data.type,
      node.data.profile,
      outgoingPorts,
      contractsByType,
    );
    const traffic =
      workload && workload.targetKey === node.id
        ? toTraffic(workload, sending)
        : null;
    return {
      ...node,
      ariaLabel: `${node.data.name}, ${templateName}${
        traffic ? `, receives the load at ${traffic.label}` : ""
      }`,
      data: {
        ...node.data,
        templateName,
        errorCount: nodeIssues.filter((issue) => issue.severity === "ERROR")
          .length,
        warningCount: nodeIssues.filter((issue) => issue.severity === "WARNING")
          .length,
        issueFields: nodeIssues.flatMap((issue) =>
          issue.severity === "ERROR" && issue.field ? [issue.field] : [],
        ),
        ports,
        runtime: runtime.get(node.id)?.view ?? null,
        traffic,
      },
    };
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
}: Readonly<ScenarioCanvasProps>) {
  // The graph state lives in the reducer; every change goes through dispatch.
  const [state, dispatch] = useReducer(graphReducer, graph, toCanvasState);
  // React Flow helpers: screen-to-board coordinates and viewport clamping/framing.
  const { screenToFlowPosition } = useReactFlow();
  const { minZoom, fitToBoard } = useBoardViewport();
  // Screen state that is not part of the graph.
  const area = useRef<HTMLDivElement>(null);
  const inspectorRef = useRef<HTMLElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const focusInspectorOnOpenRef = useRef(false);
  const restoreFocusOnCloseRef = useRef(false);
  const wasPanelOpenRef = useRef(false);
  const [resolving, setResolving] = useState(false);
  const [dragging, setDragging] = useState(false);
  // What the side panel shows when no node is selected.
  const [panel, setPanel] = useState<"details" | "issues" | "load" | "activity" | null>(
    null,
  );
  // The CPU and memory panel under the canvas: Run opens it and it stays as the person leaves it.
  const [metricsOpen, setMetricsOpen] = useState(readPanelOpen);
  function showMetrics(open: boolean) {
    setMetricsOpen(open);
    writePanelOpen(open);
  }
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

  // Unsaved work kept in this browser, per account and scenario.
  const draft = useGraphDraft(
    userId === undefined ? null : draftKey(userId, scenario.id),
    state,
  );
  const pendingDraft = draft.pending;

  function restoreDraft() {
    if (!pendingDraft) return;
    dispatch({ type: "restored", draft: pendingDraft });
    draft.take();
  }

  const experiment = useExecution(projectId, scenarioId, initialExecution);
  const metricsSeries = useExecutionMetrics(
    projectId,
    scenarioId,
    experiment.execution?.id ?? null,
    experiment.active,
  );
  // An experiment holds the scenario from the reservation until its cleanup ends (#86).
  const readOnly = experiment.active;
  const runtime: Runtime = useMemo(() => {
    const byKey: Runtime = new Map();
    if (!experiment.active) return byKey;
    for (const component of experiment.execution?.components ?? []) {
      byKey.set(component.key, {
        view: component.status ? nodeView(component.status) : null,
        response: component.response,
      });
    }
    return byKey;
  }, [experiment.active, experiment.execution]);
  const [dismissedFailure, setDismissedFailure] = useState<number | null>(null);
  const failure =
    experiment.execution?.stopCause === "FAILURE" &&
    experiment.execution.id !== dismissedFailure
      ? experiment.execution
      : null;

  // A backend restart ended the experiment (#90). Shown while its containers go, then until dismissed.
  const [dismissedInterruption, setDismissedInterruption] = useState<
    number | null
  >(null);
  const interrupted =
    experiment.execution?.interruptedPhase &&
    experiment.execution.id !== dismissedInterruption
      ? experiment.execution
      : null;

  // Shown until the cleanup succeeds; a new Stop clears the count while the backend tries again.
  const failedCleanup =
    experiment.active && (experiment.execution?.cleanupFailures ?? 0) > 0
      ? experiment.execution
      : null;

  const sending = isSendingTraffic(experiment.execution);
  const displayed = useMemo(
    () =>
      toDisplayed(
        state.nodes,
        state.edges,
        state.issues,
        templatesByKey,
        contractsByType,
        runtime,
        state.workload,
        sending,
      ),
    [
      state.nodes,
      state.edges,
      state.issues,
      templatesByKey,
      contractsByType,
      runtime,
      state.workload,
      sending,
    ],
  );
  const capabilitiesByNode = useMemo(
    () => offeredCapabilitiesMap(state.nodes, state.edges, contractsByType),
    [state.nodes, state.edges, contractsByType],
  );
  const displayedEdges = useMemo(
    () =>
      toDisplayedEdges(
        state.edges,
        state.nodes,
        state.issues,
        contractsByType,
        capabilitiesByNode,
      ),
    [state.edges, state.nodes, state.issues, contractsByType, capabilitiesByNode],
  );

  // Where an arrow may be dropped: on another node that offers what the port accepts,
  // and only once per port and target.
  function canConnect(connection: Connection | Edge) {
    const source = state.nodes.find((node) => node.id === connection.source);
    const target = state.nodes.find((node) => node.id === connection.target);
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
  const selectedId = selected?.id ?? null;
  const selectedMetricComponent = useMemo(
    () =>
      selectedId
        ? metricsSeries.metrics?.components.find(
            (component) => component.key === selectedId,
          )
        : undefined,
    [selectedId, metricsSeries.metrics],
  );
  const selectedCounters = useMemo(
    () => counterReadings(selectedMetricComponent, metricsSeries.samples),
    [selectedMetricComponent, metricsSeries.samples],
  );
  const selectedBackends = useMemo(
    () => backendReadings(selectedMetricComponent, metricsSeries.samples),
    [selectedMetricComponent, metricsSeries.samples],
  );
  const panelOpen = Boolean(selected) || panel !== null;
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

  // Move focus into the side panel only when opened from a header button and without stealing
  // focus from an auto-focused field (such as ScenarioDetails). On close or node deletion,
  // restore focus so it never falls orphaned onto document.body.
  useEffect(() => {
    const wasOpen = wasPanelOpenRef.current;
    wasPanelOpenRef.current = panelOpen;
    if (!panelOpen) {
      if (
        wasOpen &&
        (restoreFocusOnCloseRef.current ||
          document.activeElement === document.body)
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
  }, [panelOpen, panel]);

  // Opens the details or the issues in the side panel, or closes them when already open.
  function togglePanel(
    next: "details" | "issues" | "load" | "activity",
    trigger?: HTMLElement | null,
  ) {
    const closing = panel === next && !selected;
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
    if (selected) select(null);
    setPanel(next);
  }

  // Closes any open inspector panel (via Escape or Close button) and restores focus safely.
  function closeInspector() {
    if (selected) {
      const nodeEl = area.current?.querySelector<HTMLElement>(
        `.react-flow__node[data-id="${CSS.escape(selected.id)}"]`,
      );
      returnFocusRef.current = nodeEl ?? null;
    }
    restoreFocusOnCloseRef.current = true;
    focusInspectorOnOpenRef.current = false;
    if (selected) select(null);
    setPanel(null);
  }

  // Ensures deleting the inspected component restores focus to the canvas rather than document.body.
  function dispatchFromInspector(action: Parameters<typeof dispatch>[0]) {
    if (action.type === "removed") {
      returnFocusRef.current = null;
      restoreFocusOnCloseRef.current = true;
    }
    dispatch(action);
  }

  // Selects one node, or none with null, the same way a click on the canvas does.
  function select(key: string | null) {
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
    void fitToBoard({ nodes: [{ id: key }], padding: "24px" });
  }

  // Adds a node from a template: in the middle of the canvas, or where it was dropped.
  function add(
    template: ComponentTemplateDTO,
    point?: { x: number; y: number },
  ) {
    const rect = area.current!.getBoundingClientRect();
    const position = screenToFlowPosition(
      point ?? {
        x: rect.left + rect.width / 2 - 88,
        y: rect.top + rect.height / 2 - 40,
      },
    );
    dispatch({
      type: "added",
      key: crypto.randomUUID(),
      template,
      position: { x: Math.round(position.x), y: Math.round(position.y) },
    });
  }

  // A template dropped from the component list: the list put its key in the drag data.
  function drop(event: DragEvent) {
    const template = templatesByKey.get(
      event.dataTransfer.getData(TEMPLATE_MIME),
    );
    setDragging(false);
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
      (latest) => dispatch({ type: "reloaded", graph: latest }),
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
    if (!error) showMetrics(true);
    if (!(error instanceof HttpError) || error.status !== 409) return;
    if (await reservedElsewhere()) return;
    // Another tab saved a newer revision. This tab shows it and never runs it without a new click.
    try {
      const latest = await getGraph(projectId, scenarioId);
      if (latest.revision === revision) return;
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
      <header className="flex min-h-14 shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-b px-2 py-2 sm:h-14 sm:flex-nowrap sm:gap-3 sm:px-3 sm:py-0">
        <Link
          to="/"
          aria-label="Infracture home"
          className="grid size-9 shrink-0 place-items-center rounded-md text-foreground active:scale-[0.96] pointer-fine:hover:bg-accent motion-safe:transition-[background-color,scale] motion-safe:duration-150"
        >
          <Logo part="mark" className="h-[18px] w-auto" />
        </Link>
        <nav
          aria-label="Breadcrumb"
          className="min-w-0 flex-1 max-sm:basis-40"
        >
          <ol className="flex min-w-0 items-center gap-1.5 text-sm max-sm:flex-col max-sm:items-start max-sm:gap-0">
            <li className="max-w-full min-w-12 truncate text-muted-foreground max-sm:text-xs">
              <Link to={`/projects/${project.id}`} className={CRUMB_LINK}>
                {project.name}
              </Link>
            </li>
            <li
              aria-hidden="true"
              className="text-muted-foreground/60 max-sm:hidden"
            >
              /
            </li>
            <li aria-current="page" className="max-w-full min-w-0 shrink-[0.1]">
              <h1
                title={scenario.name}
                className="truncate font-display text-[15px] leading-5 font-semibold"
              >
                {scenario.name}
              </h1>
            </li>
          </ol>
        </nav>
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
            aria-pressed={panel === "load" && !selected}
            onClick={(event) => togglePanel("load", event.currentTarget)}
            aria-label="Load"
            title="Scenario load"
            size="icon"
            className="text-muted-foreground aria-pressed:bg-accent aria-pressed:text-foreground dark:aria-pressed:bg-accent"
          >
            <GaugeIcon />
          </Button>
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
          {experiment.execution && (
            <Button
              type="button"
              variant="ghost"
              aria-pressed={panel === "activity" && !selected}
              onClick={(event) => togglePanel("activity", event.currentTarget)}
              aria-label="Activity"
              title="What happened in the experiment"
              size="icon"
              className="text-muted-foreground aria-pressed:bg-accent aria-pressed:text-foreground dark:aria-pressed:bg-accent"
            >
              <ActivityIcon />
            </Button>
          )}
          {experiment.execution && (
            <ExecutionBadge execution={experiment.execution} />
          )}
          <SaveStatus state={state} />
          <Button
            type="button"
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
      </header>

      <div
        className={`grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] max-lg:content-start lg:grid-rows-[minmax(0,1fr)_auto] ${
          panelOpen
            ? "lg:grid-cols-[15rem_minmax(0,1fr)_20rem]"
            : "lg:grid-cols-[15rem_minmax(0,1fr)]"
        }`}
      >
        {/* Left: the component list. */}
        <aside className="flex min-h-0 flex-col border-b lg:row-span-2 lg:border-r lg:border-b-0">
          <ComponentPalette
            templates={templates}
            count={state.nodes.length}
            readOnly={readOnly}
            onAdd={(template) => add(template)}
          />
        </aside>

        {/* Centre: the canvas. The wrapper receives templates dragged from the list. */}
        <div
          ref={area}
          tabIndex={-1}
          onDragOver={(event) => {
            if (!readOnly && event.dataTransfer.types.includes(TEMPLATE_MIME)) {
              event.preventDefault();
              event.dataTransfer.dropEffect = "copy";
              if (!dragging) setDragging(true);
            }
          }}
          onDragLeave={(event) => {
            if (
              !event.currentTarget.contains(event.relatedTarget as Node | null)
            ) {
              setDragging(false);
            }
          }}
          onDrop={drop}
          className="relative min-h-0 outline-none max-lg:h-[60svh]"
        >
          {/* Controlled React Flow: it reports moves, selections and deletions through onNodesChange,
              and the reducer decides. The extents and zoom limits keep everything on the board. */}
          <ReactFlow
            nodes={displayed}
            edges={displayedEdges}
            nodeTypes={nodeTypes}
            // While read-only only selecting and measuring go through, so a node can still be inspected.
            onNodesChange={(changes) =>
              dispatch({
                type: "nodesChanged",
                changes: (readOnly
                  ? changes.filter(
                      (change) =>
                        change.type === "select" ||
                        change.type === "dimensions",
                    )
                  : changes) as NodeChange<ComponentNodeModel>[],
              })
            }
            onEdgesChange={(changes) =>
              dispatch({
                type: "edgesChanged",
                changes: readOnly
                  ? changes.filter((change) => change.type === "select")
                  : changes,
              })
            }
            nodesDraggable={!readOnly}
            nodesConnectable={!readOnly}
            onConnect={(connection) =>
              !readOnly &&
              dispatch({
                type: "connected",
                connection: {
                  sourceKey: connection.source,
                  port: connection.sourceHandle ?? "",
                  targetKey: connection.target,
                },
              })
            }
            isValidConnection={canConnect}
            deleteKeyCode={readOnly ? null : ["Backspace", "Delete"]}
            nodeExtent={BOARD_EXTENT}
            translateExtent={VIEW_EXTENT}
            minZoom={minZoom}
            maxZoom={1.5}
            attributionPosition="top-right"
            onInit={() => fitToBoard()}
            style={FLOW_THEME}
            aria-label="Scenario graph"
          >
            <Background variant={BackgroundVariant.Dots} gap={20} size={1.2} />
            <Controls
              showInteractive={false}
              showFitView={false}
              position="bottom-left"
            >
              <ControlButton
                onClick={() => fitToBoard()}
                title="Fit view"
                aria-label="Fit view"
              >
                <MaximizeIcon style={{ fill: "none" }} />
              </ControlButton>
            </Controls>
            <MiniMap
              pannable
              zoomable
              position="bottom-right"
              ariaLabel="Mini map"
              style={{ width: 120, height: 80 }}
              nodeBorderRadius={12}
              nodeColor={(node) => {
                const { errorCount, warningCount } = (node as DisplayedNode)
                  .data;
                if (errorCount > 0) return "var(--failed-fill)";
                return warningCount > 0
                  ? "var(--degraded-fill)"
                  : "var(--accent)";
              }}
              className={`rounded-lg border max-sm:hidden ${
                state.nodes.length === 0 ? "hidden" : ""
              }`}
            />
          </ReactFlow>

          {/* Overlays: drop zone, empty state, and save errors or conflicts. */}
          {dragging && (
            <div className="pointer-events-none absolute inset-2 grid place-items-center rounded-xl border-2 border-dashed border-foreground/35 bg-foreground/[0.03]">
              <p className="rounded-md bg-card px-3 py-1.5 text-sm font-medium">
                Drop to add it here
              </p>
            </div>
          )}

          {state.nodes.length === 0 && !dragging && (
            <div className="pointer-events-none absolute inset-0 grid place-items-center p-6">
              <div className="flex max-w-80 flex-col items-center gap-1.5 rounded-xl border border-dashed border-input bg-background/80 px-6 py-5 text-center">
                <h2 className="text-sm font-semibold">No components yet</h2>
                <p className="type-small text-muted-foreground">
                  Click a component in the list, or drag it here.
                </p>
              </div>
            </div>
          )}

          <div className="pointer-events-none absolute inset-x-3 top-3 z-10 mx-auto flex max-w-xl flex-col gap-2 *:pointer-events-auto">
            {pendingDraft && (
              <Alert className="bg-card shadow-lg">
                <HistoryIcon />
                <AlertTitle>You have unsaved changes from earlier</AlertTitle>
                <AlertDescription className="flex flex-col gap-3">
                  <span>{draftDescription(pendingDraft, state.revision)}</span>
                  <span className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      onClick={restoreDraft}
                      disabled={readOnly}
                    >
                      Restore my changes
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={draft.discard}
                      className="text-foreground"
                    >
                      Discard them
                    </Button>
                  </span>
                </AlertDescription>
              </Alert>
            )}
            {state.status === "expired" && (
              <Alert
                variant="destructive"
                role="alert"
                className="bg-card shadow-lg"
              >
                <CircleAlertIcon />
                <AlertTitle>Your session has expired</AlertTitle>
                <AlertDescription className="flex flex-col gap-3">
                  <span>
                    Your changes are kept in this browser. Sign in again to save
                    them.
                  </span>
                  <span>
                    <Link
                      to={`/login?${new URLSearchParams({ redirectTo: location.pathname })}`}
                      className={buttonVariants({
                        className: "text-primary-foreground",
                      })}
                    >
                      Sign in again
                    </Link>
                  </span>
                </AlertDescription>
              </Alert>
            )}
            {readOnly && (
              <Alert className="bg-card shadow-lg">
                <LockIcon />
                <AlertTitle>
                  The scenario is read-only while the experiment runs
                </AlertTitle>
                <AlertDescription>
                  Stop the experiment to edit it again. Select a component to
                  see its state.
                </AlertDescription>
              </Alert>
            )}
            {failure && (
              <Alert
                variant="destructive"
                role="alert"
                className="bg-card shadow-lg"
              >
                <CircleXIcon />
                <AlertTitle>The experiment failed</AlertTitle>
                <AlertDescription className="flex flex-col gap-3">
                  <span className="[overflow-wrap:anywhere]">
                    {failure.failureReason ?? "The backend did not say why."}
                  </span>
                  <span>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setDismissedFailure(failure.id)}
                      className="text-foreground"
                    >
                      Dismiss
                    </Button>
                  </span>
                </AlertDescription>
              </Alert>
            )}
            {interrupted?.interruptedPhase && (
              <Alert role="status" className="bg-card shadow-lg">
                <CircleAlertIcon />
                <AlertTitle>
                  The backend restarted while this experiment was{" "}
                  {interruptedDoing[interrupted.interruptedPhase]}
                </AlertTitle>
                <AlertDescription className="flex flex-col gap-3">
                  {experiment.active ? (
                    <span>
                      Its containers are being removed. Run unlocks when that
                      ends.
                    </span>
                  ) : (
                    <>
                      <span>
                        It was not resumed. Run starts a new experiment.
                      </span>
                      <span>
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() =>
                            setDismissedInterruption(interrupted.id)
                          }
                        >
                          Dismiss
                        </Button>
                      </span>
                    </>
                  )}
                </AlertDescription>
              </Alert>
            )}
            {failedCleanup && (
              <Alert
                variant="destructive"
                role="alert"
                className="bg-card shadow-lg"
              >
                <CircleXIcon />
                <AlertTitle>
                  {failedCleanup.cleanupRetryNeeded
                    ? "The cleanup could not finish"
                    : "The cleanup failed, trying again"}
                </AlertTitle>
                <AlertDescription className="flex flex-col gap-3">
                  <span className="[overflow-wrap:anywhere]">
                    {failedCleanup.cleanupError}
                  </span>
                  <span>
                    Run stays blocked and the scenario stays read-only until
                    nothing of this experiment is left.{" "}
                    {failedCleanup.cleanupRetryNeeded
                      ? "Fix the cause in Docker and press Retry cleanup."
                      : "The backend tries again on its own."}
                  </span>
                </AlertDescription>
              </Alert>
            )}
            {experiment.error && (
              <Alert
                variant="destructive"
                role="alert"
                className="bg-card shadow-lg"
              >
                <CircleAlertIcon />
                <AlertTitle>
                  {experiment.active
                    ? "Could not stop the experiment"
                    : "Could not run the scenario"}
                </AlertTitle>
                <AlertDescription className="flex flex-col gap-3">
                  <span>{experiment.error}</span>
                  <span>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={experiment.dismissError}
                      className="text-foreground"
                    >
                      Dismiss
                    </Button>
                  </span>
                </AlertDescription>
              </Alert>
            )}
            {(state.status === "failed" || state.status === "conflict") && (
              <Alert
                variant="destructive"
                role="alert"
                className="bg-card shadow-lg"
              >
                <CircleAlertIcon />
                <AlertTitle>
                  {state.status === "conflict"
                    ? "This scenario was saved somewhere else"
                    : "Could not save the graph"}
                </AlertTitle>
                <AlertDescription className="flex flex-col gap-3">
                  <span>{`${state.error} Your changes are still here.`}</span>
                  {state.status === "conflict" && (
                    <span className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        disabled={resolving}
                        onClick={() => resolve(false)}
                        className="text-foreground"
                      >
                        Discard mine and reload
                      </Button>
                      <Button
                        type="button"
                        disabled={resolving}
                        onClick={() => resolve(true)}
                      >
                        Save mine over it
                      </Button>
                    </span>
                  )}
                </AlertDescription>
              </Alert>
            )}
          </div>
        </div>

        {/* Under the canvas: the CPU and memory of the latest execution, in view while it runs. */}
        {experiment.execution && (
          <div className="min-w-0 lg:col-start-2 lg:row-start-2">
            <ExecutionMetrics
              execution={experiment.execution}
              series={metricsSeries}
              open={metricsOpen}
              onOpenChange={showMetrics}
            />
          </div>
        )}

        {/* Right: the selected node's configuration, the issues, the scenario details or the load. */}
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
            className="min-h-0 overflow-y-auto border-t p-4 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 lg:col-start-3 lg:row-span-2 lg:row-start-1 lg:border-t-0 lg:border-l lg:p-5"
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
                runtime={runtime.get(selected.id)?.view ?? null}
                response={runtime.get(selected.id)?.response ?? null}
                counters={selectedCounters}
                backends={selectedBackends}
                readOnly={readOnly}
                dispatch={dispatchFromInspector}
                onClose={closeInspector}
              />
            )}
            {!selected && panel === "issues" && (
              <IssueList
                issues={locateIssues(state.issues, state.nodes, state.edges)}
                stale={state.dirty}
                onLocate={locate}
                onLocateLoad={() => setPanel("load")}
                onClose={closeInspector}
              />
            )}
            {!selected && panel === "load" && (
              <WorkloadInspector
                workload={state.workload}
                profiles={workloadProfiles}
                nodes={state.nodes}
                contractsByType={contractsByType}
                capabilitiesByNode={capabilitiesByNode}
                issues={state.issues.filter(
                  (issue) => issue.target.kind === "WORKLOAD",
                )}
                execution={experiment.execution}
                readOnly={readOnly}
                dispatch={dispatchFromInspector}
                onClose={closeInspector}
              />
            )}
            {!selected && panel === "activity" && experiment.execution && (
              <ExecutionActivity
                execution={experiment.execution}
                events={experiment.events}
                stream={experiment.stream}
                resetNotice={experiment.resetNotice}
                onClose={closeInspector}
              />
            )}
            {!selected && panel === "details" && (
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
