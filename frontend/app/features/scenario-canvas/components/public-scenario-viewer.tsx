import "@xyflow/react/dist/style.css";
import {
  Background,
  BackgroundVariant,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type NodeChange,
} from "@xyflow/react";
import {
  GaugeIcon,
  GlobeIcon,
  InfoIcon,
  LayersIcon,
  LockIcon,
  UserIcon,
  XIcon,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Link } from "react-router";
import Logo from "~/components/logo";
import { Button } from "~/components/ui/button";
import type { ComponentTemplateDTO } from "~/features/component-catalogue/model/ComponentTemplateDTO";
import type { ComponentTypeContractDTO } from "~/features/component-catalogue/model/ComponentTypeContractDTO";
import { formatDate } from "~/features/projects/details-form-data";
import type { ProjectDTO } from "~/features/projects/model/ProjectDTO";
import type { ScenarioDTO } from "~/features/projects/model/ScenarioDTO";
import { NODE_HEIGHT, NODE_WIDTH, readsFromTarget } from "../canvas-pieces";
import {
  BOARD_EXTENT,
  VIEW_EXTENT,
  configurationOf,
  FLOW_THEME,
  nodePorts,
  portLabelOf,
  READERS_HANDLE,
  LOAD_ID,
  loadLabel,
  toLoadEdge,
  toLoadNode,
  type CanvasNode,
  useBoardViewport,
} from "../canvas-view";
import { connectionId } from "../connections";
import type { PublicScenarioGraphDTO } from "../model/PublicScenarioGraphDTO";
import BoardMap, { BoardEdge } from "./board-map";
import CanvasZoom from "./canvas-zoom";
import ComponentIcon, { formatComponentType } from "./component-icon";
import LoadNodeView from "./load-node";
import ComponentNode, { type DisplayedNode } from "./component-node";
import { CRUMB_LINK } from "./scenario-bar";
import WireEdgeView, { type WireEdge } from "./wire-edge";

const nodeTypes = { component: ComponentNode, load: LoadNodeView };
const edgeTypes = { wire: WireEdgeView };
const PAN_STEP = 80;

export interface ScenarioViewerContext {
  rootLabel: string;
  rootTo: string;
  projectTo: string;
  badgeLabel: string;
  isPrivate?: boolean;
  ownerLabel: string;
  ownerDisplayName: string;
  ownerUsername: string;
  ownerProfileTo?: string | null;
  ownerInactive?: boolean;
  emptyMessage: string;
  noticeMessage: string;
}

export type PublicScenarioViewerProps = (
  | {
      project: ProjectDTO;
      context?: undefined;
    }
  | {
      project: Pick<ProjectDTO, "id" | "name">;
      context: ScenarioViewerContext;
    }
) & {
  scenario: ScenarioDTO;
  graph: PublicScenarioGraphDTO;
  templates: ComponentTemplateDTO[];
  contracts: ComponentTypeContractDTO[];
  headerAction?: ReactNode;
};

interface ReadOnlyConnection {
  id: string;
  outgoing: boolean;
  label: string;
  otherKey: string;
  otherName: string;
}

function PanelHeader({
  icon,
  caption,
  title,
  headingId,
  closeLabel,
  onClose,
}: Readonly<{
  icon: ReactNode;
  caption: string;
  title: string;
  headingId: string;
  closeLabel: string;
  onClose: () => void;
}>) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      {icon}
      <div className="min-w-0 flex-1">
        <p className="truncate type-caption text-muted-foreground">{caption}</p>
        <h2
          id={headingId}
          className="line-clamp-2 font-display text-[15px] leading-5 font-semibold [overflow-wrap:anywhere]"
        >
          {title}
        </h2>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={closeLabel}
        onClick={onClose}
        className="shrink-0 self-start text-muted-foreground"
      >
        <XIcon />
      </Button>
    </div>
  );
}

function Viewer(props: Readonly<PublicScenarioViewerProps>) {
  const { project, scenario, graph, templates, contracts, headerAction } =
    props;
  const viewerContext: ScenarioViewerContext = props.context
    ? props.context
    : {
        rootLabel: "Discover",
        rootTo: "/discover",
        projectTo: `/discover/${props.project.id}`,
        badgeLabel: "Read-only",
        isPrivate: false,
        ownerLabel: "Author",
        ownerDisplayName: props.project.author.displayName,
        ownerUsername: props.project.author.username,
        ownerProfileTo: `/users/${encodeURIComponent(props.project.author.username)}`,
        ownerInactive: false,
        emptyMessage: "This public scenario does not contain any components.",
        noticeMessage:
          "This public scenario is read-only. Private account details, editing controls and execution history are never exposed.",
      };
  const { getViewport, setViewport, zoomIn, zoomOut } = useReactFlow();
  const { minZoom, clampViewport, centreOn, fitToBoard } = useBoardViewport();
  const inspectorRef = useRef<HTMLElement>(null);

  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [panel, setPanel] = useState<"components" | "load" | "details" | null>(
    null,
  );

  const templatesByKey = useMemo(
    () => new Map(templates.map((template) => [template.key, template])),
    [templates],
  );
  const contractsByType = useMemo(
    () => new Map(contracts.map((contract) => [contract.type, contract])),
    [contracts],
  );
  const componentsByKey = useMemo(
    () =>
      new Map(graph.components.map((component) => [component.key, component])),
    [graph.components],
  );

  const displayedNodes: DisplayedNode[] = useMemo(
    () =>
      graph.components.map((component) => {
        const templateName =
          templatesByKey.get(component.templateKey)?.name ??
          formatComponentType(component.type);
        const outgoingPorts = graph.connections
          .filter((connection) => connection.sourceKey === component.key)
          .map((connection) => connection.port);
        const ports = nodePorts(
          component.type,
          component.profile,
          outgoingPorts,
          contractsByType,
        );
        const load =
          graph.workload?.targetKey === component.key
            ? `, receives the load at ${loadLabel(graph.workload)}`
            : "";
        return {
          id: component.key,
          type: "component",
          position: component.position,
          selected: component.key === selectedKey,
          draggable: false,
          connectable: false,
          // This graph never changes, so React Flow does not report sizes here and the map needs them.
          measured: { width: NODE_WIDTH, height: NODE_HEIGHT },
          ariaLabel: `${component.name}, ${templateName}${load}`,
          data: {
            templateKey: component.templateKey,
            type: component.type,
            name: component.name,
            profile: component.profile,
            parameters: component.parameters,
            templateName,
            ...configurationOf(component, contractsByType),
            errorCount: 0,
            warningCount: 0,
            issueFields: [],
            ports,
          },
        };
      }),
    [
      graph.components,
      graph.connections,
      graph.workload,
      selectedKey,
      templatesByKey,
      contractsByType,
    ],
  );

  const displayedEdges: WireEdge[] = useMemo(
    () =>
      graph.connections.map((connection) => {
        const source = componentsByKey.get(connection.sourceKey);
        const target = componentsByKey.get(connection.targetKey);
        const label = portLabelOf(
          source?.type,
          source?.profile,
          connection.port,
          contractsByType,
        );
        const reversed = readsFromTarget(source?.type, connection.port);
        return {
          id: connectionId(connection),
          type: "wire",
          source: connection.sourceKey,
          sourceHandle: connection.port,
          target: connection.targetKey,
          targetHandle:
            reversed && target?.type === "RABBITMQ" ? READERS_HANDLE : null,
          data: { portLabel: label, reversed },
          ariaLabel: `${source?.name ?? connection.sourceKey} ${label} ${target?.name ?? connection.targetKey}`,
        };
      }),
    [graph.connections, componentsByKey, contractsByType],
  );

  const loadOpen = panel === "load" && !selectedKey;
  const drawnNodes: CanvasNode[] = useMemo(
    () =>
      graph.workload
        ? [
            ...displayedNodes,
            {
              ...toLoadNode(graph.workload, displayedNodes),
              selected: loadOpen,
              draggable: false,
              connectable: false,
            },
          ]
        : displayedNodes,
    [graph.workload, displayedNodes, loadOpen],
  );
  const drawnEdges = useMemo(
    () =>
      graph.workload
        ? [...displayedEdges, ...toLoadEdge(graph.workload, displayedNodes)]
        : displayedEdges,
    [graph.workload, displayedEdges, displayedNodes],
  );

  const selectedComponent = selectedKey
    ? (componentsByKey.get(selectedKey) ?? null)
    : null;
  const panelOpen = Boolean(selectedComponent) || panel !== null;
  const canvasAreaRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const focusInspectorOnOpenRef = useRef(false);
  const restoreFocusOnCloseRef = useRef(false);
  const wasPanelOpenRef = useRef(false);

  useEffect(() => {
    if (selectedComponent) {
      returnFocusRef.current = null;
    }
  }, [selectedComponent]);

  // Move focus when opened from a header button, scroll on mobile, and restore focus on close.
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
          canvasAreaRef.current?.focus();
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
    }
    if (
      typeof window !== "undefined" &&
      window.matchMedia?.("(max-width: 1023px)").matches
    ) {
      inspectorRef.current?.scrollIntoView?.({
        behavior: "smooth",
        block: "nearest",
      });
    }
  }, [panelOpen, selectedKey, panel]);

  const selectedConnections: ReadOnlyConnection[] = useMemo(() => {
    if (!selectedComponent) return [];
    return graph.connections
      .filter(
        (connection) =>
          connection.sourceKey === selectedComponent.key ||
          connection.targetKey === selectedComponent.key,
      )
      .map((connection) => {
        const source = componentsByKey.get(connection.sourceKey);
        const target = componentsByKey.get(connection.targetKey);
        const outgoing = connection.sourceKey === selectedComponent.key;
        const otherKey = outgoing ? connection.targetKey : connection.sourceKey;
        return {
          id: connectionId(connection),
          outgoing,
          label: portLabelOf(
            source?.type,
            source?.profile,
            connection.port,
            contractsByType,
          ),
          otherKey,
          otherName: (outgoing ? target : source)?.name ?? otherKey,
        };
      });
  }, [selectedComponent, graph.connections, componentsByKey, contractsByType]);

  function selectComponent(key: string | null, center = false) {
    setSelectedKey(key);
    if (key) {
      setPanel(null);
      if (center) {
        void fitToBoard({ nodes: [{ id: key }], padding: "24px" });
      }
    }
  }

  function togglePanel(
    next: "components" | "load" | "details",
    trigger?: HTMLElement | null,
  ) {
    const closing = panel === next && !selectedKey;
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
    if (selectedKey) setSelectedKey(null);
    setPanel(next);
  }

  function closeInspector() {
    // The load opens from its piece or from a button of the header, which is where the focus goes back.
    const pressed =
      selectedComponent?.key ??
      (loadOpen && !returnFocusRef.current ? LOAD_ID : null);
    if (pressed) {
      returnFocusRef.current =
        canvasAreaRef.current?.querySelector<HTMLElement>(
          `.react-flow__node[data-id="${CSS.escape(pressed)}"]`,
        ) ?? null;
    }
    restoreFocusOnCloseRef.current = true;
    focusInspectorOnOpenRef.current = false;
    setSelectedKey(null);
    setPanel(null);
  }

  function handleNodesChange(changes: NodeChange<CanvasNode>[]) {
    for (const change of changes) {
      if (change.type === "select") {
        if (change.id === LOAD_ID) {
          if (change.selected) {
            setSelectedKey(null);
            returnFocusRef.current = null;
          }
          setPanel((open) =>
            change.selected ? "load" : open === "load" ? null : open,
          );
        } else if (change.selected) {
          setSelectedKey(change.id);
          setPanel(null);
        } else if (change.id === selectedKey) {
          setSelectedKey(null);
        }
      }
    }
  }

  function handleCanvasKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === "BUTTON" ||
        target.tagName === "A" ||
        target.tagName === "INPUT")
    ) {
      return;
    }

    if (event.key === "Escape") {
      setSelectedKey(null);
      setPanel(null);
      return;
    }
    if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      void zoomIn();
      return;
    }
    if (event.key === "-" || event.key === "_") {
      event.preventDefault();
      void zoomOut();
      return;
    }
    if (event.key === "0") {
      event.preventDefault();
      void fitToBoard();
      return;
    }
    const delta: Record<string, [number, number]> = {
      ArrowUp: [0, PAN_STEP],
      ArrowDown: [0, -PAN_STEP],
      ArrowLeft: [PAN_STEP, 0],
      ArrowRight: [-PAN_STEP, 0],
    };
    const move = delta[event.key];
    if (move) {
      event.preventDefault();
      const viewport = getViewport();
      setViewport(
        clampViewport({
          x: viewport.x + move[0],
          y: viewport.y + move[1],
          zoom: viewport.zoom,
        }),
      );
    }
  }

  const workloadTarget = graph.workload?.targetKey
    ? (componentsByKey.get(graph.workload.targetKey) ?? null)
    : null;

  return (
    <div className="flex min-h-svh flex-col bg-background lg:h-svh">
      <header className="flex min-h-14 shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-b px-2 py-2 sm:h-14 sm:flex-nowrap sm:gap-3 sm:px-3 sm:py-0">
        <Link
          to="/"
          aria-label="Infracture home"
          className="grid size-9 shrink-0 place-items-center rounded-md text-foreground active:scale-[0.96] pointer-fine:hover:bg-accent motion-safe:transition-[background-color,scale] motion-safe:duration-150"
        >
          <Logo part="mark" className="h-[18px] w-auto" />
        </Link>
        <nav aria-label="Breadcrumb" className="min-w-0 flex-1 max-sm:basis-40">
          <ol className="flex min-w-0 items-center gap-1.5 text-sm max-sm:flex-col max-sm:items-start max-sm:gap-0">
            <li className="shrink-0 text-muted-foreground max-sm:hidden">
              <Link to={viewerContext.rootTo} className={CRUMB_LINK}>
                {viewerContext.rootLabel}
              </Link>
            </li>
            <li
              aria-hidden="true"
              className="text-muted-foreground/60 max-sm:hidden"
            >
              /
            </li>
            <li className="max-w-full min-w-12 truncate text-muted-foreground max-sm:text-xs">
              <Link to={viewerContext.projectTo} className={CRUMB_LINK}>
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
          <span className="hidden items-center gap-1.5 rounded-full border bg-card px-2.5 py-1 type-caption text-muted-foreground sm:inline-flex">
            {viewerContext.isPrivate ? (
              <LockIcon aria-hidden="true" className="size-3.5" />
            ) : (
              <GlobeIcon aria-hidden="true" className="size-3.5" />
            )}
            {viewerContext.badgeLabel}
          </span>

          {headerAction}

          <Button
            type="button"
            variant="ghost"
            aria-pressed={panel === "components" && !selectedComponent}
            onClick={(event) => togglePanel("components", event.currentTarget)}
            aria-label={`Components (${graph.components.length})`}
            title="List components"
            className="gap-1.5 px-2.5 text-muted-foreground aria-pressed:bg-accent aria-pressed:text-foreground dark:aria-pressed:bg-accent"
          >
            <LayersIcon className="size-4" />
            <span className="font-mono text-xs tabular-nums">
              {graph.components.length}
            </span>
          </Button>

          <Button
            type="button"
            variant="ghost"
            aria-pressed={panel === "load" && !selectedComponent}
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
            aria-pressed={panel === "details" && !selectedComponent}
            onClick={(event) => togglePanel("details", event.currentTarget)}
            aria-label="Details"
            title="Scenario details"
            size="icon"
            className="text-muted-foreground aria-pressed:bg-accent aria-pressed:text-foreground dark:aria-pressed:bg-accent"
          >
            <InfoIcon />
          </Button>
        </div>
      </header>

      <main
        className={`grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] max-lg:content-start ${
          panelOpen ? "lg:grid-cols-[minmax(0,1fr)_20rem]" : ""
        }`}
      >
        <div
          ref={canvasAreaRef}
          tabIndex={0}
          aria-label="Read-only scenario canvas"
          onKeyDown={handleCanvasKeyDown}
          className="relative min-h-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring max-lg:h-[60svh]"
        >
          <ReactFlow
            nodes={drawnNodes}
            edges={drawnEdges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodesChange={handleNodesChange}
            onPaneClick={() => setSelectedKey(null)}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable
            nodesFocusable
            edgesFocusable
            deleteKeyCode={null}
            nodeExtent={BOARD_EXTENT}
            translateExtent={VIEW_EXTENT}
            minZoom={minZoom}
            maxZoom={1.5}
            attributionPosition="top-right"
            onInit={() => fitToBoard()}
            style={FLOW_THEME}
            aria-label="Read-only scenario graph"
          >
            <Background variant={BackgroundVariant.Dots} gap={32} size={1.5} />
            <CanvasZoom onFit={() => void fitToBoard()} />
            <BoardEdge />
            <BoardMap nodes={drawnNodes} onMove={centreOn} className="mb-16!" />
          </ReactFlow>

          {drawnNodes.length === 0 && (
            <div className="pointer-events-none absolute inset-0 grid place-items-center p-6">
              <div className="flex max-w-80 flex-col items-center gap-1.5 rounded-xl border border-dashed border-input bg-background/80 px-6 py-5 text-center">
                <h2 className="text-sm font-semibold">No components yet</h2>
                <p className="type-small text-muted-foreground">
                  {viewerContext.emptyMessage}
                </p>
              </div>
            </div>
          )}
        </div>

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
            className="min-h-0 overflow-y-auto border-t p-4 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 lg:border-t-0 lg:border-l lg:p-5"
          >
            {selectedComponent && (
              <section
                aria-labelledby="public-inspector-heading"
                className="flex flex-col gap-5"
              >
                <PanelHeader
                  icon={<ComponentIcon type={selectedComponent.type} />}
                  caption={
                    templatesByKey.get(selectedComponent.templateKey)?.name ??
                    formatComponentType(selectedComponent.type)
                  }
                  title={selectedComponent.name}
                  headingId="public-inspector-heading"
                  closeLabel="Close inspector"
                  onClose={closeInspector}
                />

                <section
                  aria-labelledby="public-config-heading"
                  className="flex flex-col gap-2"
                >
                  <h3
                    id="public-config-heading"
                    className="text-sm font-medium"
                  >
                    Configuration
                  </h3>
                  <dl
                    aria-label="Component configuration"
                    className="flex flex-col gap-1.5 rounded-lg border bg-card p-3 font-mono text-xs leading-4"
                  >
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted-foreground">type</dt>
                      <dd>{selectedComponent.type}</dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted-foreground">profile</dt>
                      <dd>{selectedComponent.profile ?? "—"}</dd>
                    </div>
                    {Object.entries(selectedComponent.parameters).map(
                      ([name, value]) => (
                        <div key={name} className="flex justify-between gap-3">
                          <dt className="truncate text-muted-foreground">
                            {name}
                          </dt>
                          <dd className="shrink-0 tabular-nums">{value}</dd>
                        </div>
                      ),
                    )}
                  </dl>
                </section>

                <section
                  aria-labelledby="public-connections-heading"
                  className="flex flex-col gap-2"
                >
                  <h3
                    id="public-connections-heading"
                    className="text-sm font-medium"
                  >
                    Connections
                  </h3>
                  {selectedConnections.length === 0 ? (
                    <p className="type-small text-muted-foreground">
                      No connections on this component.
                    </p>
                  ) : (
                    <ul className="flex flex-col gap-1.5">
                      {selectedConnections.map((connection) => {
                        const label = connection.outgoing
                          ? `${connection.label} → ${connection.otherName}`
                          : `${connection.otherName} → ${connection.label}`;
                        return (
                          <li key={connection.id}>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                selectComponent(connection.otherKey, true)
                              }
                              className="h-auto w-full justify-start px-2.5 py-2 text-left text-sm font-normal"
                            >
                              <span className="truncate">{label}</span>
                            </Button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>

                {graph.workload &&
                  graph.workload.targetKey === selectedComponent.key && (
                    <section
                      aria-labelledby="public-node-load-heading"
                      className="flex flex-col gap-2 rounded-lg border bg-card p-3"
                    >
                      <h3
                        id="public-node-load-heading"
                        className="text-sm font-medium"
                      >
                        Scenario load target
                      </h3>
                      <p className="type-small text-muted-foreground">
                        Receives{" "}
                        <span className="font-mono text-foreground">
                          {graph.workload.profile ?? "configured"}
                        </span>{" "}
                        traffic.
                      </p>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => togglePanel("load")}
                        className="self-start"
                      >
                        Inspect load
                      </Button>
                    </section>
                  )}
              </section>
            )}

            {!selectedComponent && panel === "components" && (
              <section
                aria-labelledby="public-components-heading"
                className="flex flex-col gap-4"
              >
                <PanelHeader
                  icon={
                    <span
                      aria-hidden
                      className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent"
                    >
                      <LayersIcon className="size-4" strokeWidth={1.6} />
                    </span>
                  }
                  caption="Read-only graph"
                  title="Components"
                  headingId="public-components-heading"
                  closeLabel="Close components"
                  onClose={closeInspector}
                />

                {graph.components.length === 0 ? (
                  <p className="type-small text-muted-foreground">
                    This scenario has no components yet.
                  </p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {graph.components.map((component) => (
                      <li key={component.key}>
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => selectComponent(component.key, true)}
                          className="h-auto w-full justify-start gap-2.5 px-3 py-2.5 text-left"
                        >
                          <ComponentIcon
                            type={component.type}
                            className="size-7"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium text-foreground">
                              {component.name}
                            </span>
                            <span className="block truncate type-caption text-muted-foreground">
                              {templatesByKey.get(component.templateKey)
                                ?.name ?? formatComponentType(component.type)}
                              {component.profile
                                ? ` · ${component.profile}`
                                : ""}
                            </span>
                          </span>
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            {!selectedComponent && panel === "load" && (
              <section
                aria-labelledby="public-load-heading"
                className="flex flex-col gap-5"
              >
                <PanelHeader
                  icon={
                    <span
                      aria-hidden
                      className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent"
                    >
                      <GaugeIcon className="size-4" strokeWidth={1.6} />
                    </span>
                  }
                  caption="Scenario"
                  title="Load"
                  headingId="public-load-heading"
                  closeLabel="Close load"
                  onClose={closeInspector}
                />

                {graph.workload === null ? (
                  <p className="type-small text-muted-foreground">
                    This scenario has no load configured.
                  </p>
                ) : (
                  <div className="flex flex-col gap-4">
                    <div className="flex flex-col gap-1.5">
                      <h3 className="text-sm font-medium">Target</h3>
                      {workloadTarget ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            selectComponent(workloadTarget.key, true)
                          }
                          className="h-auto w-full justify-start px-2.5 py-2 text-left text-sm font-normal"
                        >
                          <span className="truncate">
                            {workloadTarget.name}
                          </span>
                        </Button>
                      ) : (
                        <p className="type-small text-muted-foreground">
                          No target component selected.
                        </p>
                      )}
                    </div>

                    <dl
                      aria-label="Load configuration"
                      className="flex flex-col gap-1.5 rounded-lg border bg-card p-3 font-mono text-xs leading-4"
                    >
                      <div className="flex justify-between gap-3">
                        <dt className="text-muted-foreground">profile</dt>
                        <dd>{graph.workload.profile ?? "—"}</dd>
                      </div>
                      {Object.entries(graph.workload.parameters).map(
                        ([name, value]) => (
                          <div
                            key={name}
                            className="flex justify-between gap-3"
                          >
                            <dt className="truncate text-muted-foreground">
                              {name}
                            </dt>
                            <dd className="shrink-0 tabular-nums">{value}</dd>
                          </div>
                        ),
                      )}
                      <div className="flex justify-between gap-3">
                        <dt className="text-muted-foreground">seed</dt>
                        <dd className="tabular-nums">{graph.workload.seed}</dd>
                      </div>
                    </dl>
                  </div>
                )}
              </section>
            )}

            {!selectedComponent && panel === "details" && (
              <section
                aria-labelledby="public-details-heading"
                className="flex flex-col gap-5"
              >
                <PanelHeader
                  icon={
                    <span
                      aria-hidden
                      className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent"
                    >
                      <InfoIcon className="size-4" strokeWidth={1.6} />
                    </span>
                  }
                  caption={`Scenario, revision ${graph.revision}`}
                  title="Details"
                  headingId="public-details-heading"
                  closeLabel="Close details"
                  onClose={closeInspector}
                />

                <div className="flex flex-col gap-2">
                  <h3 className="text-sm font-medium">{scenario.name}</h3>
                  {scenario.description && (
                    <p className="type-small text-muted-foreground">
                      {scenario.description}
                    </p>
                  )}
                </div>

                <dl className="flex flex-col gap-2 rounded-lg border bg-card p-3 type-small">
                  <div className="flex flex-col gap-0.5">
                    <dt className="type-caption text-muted-foreground">
                      Project
                    </dt>
                    <dd>
                      <Link
                        to={viewerContext.projectTo}
                        className="text-foreground underline-offset-4 hover:underline"
                      >
                        {project.name}
                      </Link>
                    </dd>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <dt className="type-caption text-muted-foreground">
                      {viewerContext.ownerLabel}
                    </dt>
                    <dd>
                      {viewerContext.ownerProfileTo ? (
                        <Link
                          to={viewerContext.ownerProfileTo}
                          className="inline-flex items-center gap-1.5 text-foreground underline-offset-4 hover:underline"
                        >
                          <UserIcon aria-hidden="true" className="size-3.5" />
                          {viewerContext.ownerDisplayName} (@
                          {viewerContext.ownerUsername})
                        </Link>
                      ) : (
                        <span className="inline-flex flex-wrap items-center gap-1.5 text-foreground">
                          <UserIcon aria-hidden="true" className="size-3.5" />
                          {viewerContext.ownerDisplayName} (@
                          {viewerContext.ownerUsername})
                          {viewerContext.ownerInactive && (
                            <span className="rounded-full border bg-muted px-2 py-0.5 type-caption text-muted-foreground">
                              Inactive
                            </span>
                          )}
                        </span>
                      )}
                    </dd>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <dt className="type-caption text-muted-foreground">
                      Updated
                    </dt>
                    <dd className="text-muted-foreground">
                      {formatDate(scenario.updatedAt)}
                    </dd>
                  </div>
                </dl>

                <p className="rounded-lg border bg-card p-3 type-small text-muted-foreground">
                  {viewerContext.noticeMessage}
                </p>
              </section>
            )}
          </aside>
        )}
      </main>
    </div>
  );
}

export default function PublicScenarioViewer(
  props: Readonly<PublicScenarioViewerProps>,
) {
  return (
    <ReactFlowProvider>
      <Viewer {...props} />
    </ReactFlowProvider>
  );
}
