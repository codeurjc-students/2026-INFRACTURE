import { PlayIcon, RotateCwIcon, ZapIcon } from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from "react";
import ComponentIcon, {
  formatComponentType,
} from "~/features/scenario-canvas/components/component-icon";
import { StatusIcon } from "~/features/scenario-canvas/components/status-icon";
import {
  connectionState,
  DEPENDENCIES,
  DRAFT,
  formatP95,
  NODE_IDS,
  NODES,
  scenarioReducer,
  type Health,
  type NodeId,
} from "../fault-scenario";
import { prefersReducedMotion } from "../use-reveal";

type StepId = "draft" | "running" | "failed" | "recover" | "live";

const STEPS: { id: StepId; title: string; text: string }[] = [
  {
    id: "draft",
    title: "Draw the system.",
    text: "Pick components from the catalogue and connect them. Infracture checks every connection before anything is allowed to run.",
  },
  {
    id: "running",
    title: "Run it on your machine.",
    text: "Each component becomes a container on its own Docker network. Load starts, and the catalog’s p95 settles at 0.18 s.",
  },
  {
    id: "failed",
    title: "Break it on purpose.",
    text: "Stop orders-db. The services that need it turn amber, the worker retries its writes, and the catalog climbs past two seconds.",
  },
  {
    id: "recover",
    title: "Watch it come back.",
    text: "Stop the fault. orders-db returns through Recovering, and the system cools down on its own.",
  },
  {
    id: "live",
    title: "Now break something else.",
    text: "Select any component and press Inject fault. Try the cache, then the orders worker: one slows every read down, the other only leaves work waiting in the queue.",
  },
];

const STATE_WORDS: Record<Health, string> = {
  healthy: "Healthy",
  degraded: "Degraded",
  failed: "Failed",
  recovering: "Recovering",
};

const TYPES = [
  "HTTP_SERVICE",
  "WORKER",
  "POSTGRESQL",
  "REDIS",
  "RABBITMQ",
  "LOAD_BALANCER",
];

const HOT_P95 = 1000;
// The example starts as if the run had been going for a while.
const CLOCK_OFFSET_SECONDS = 130;
const SAMPLES = 48;

function pad(value: number) {
  return String(value).padStart(2, "0");
}

interface Layout {
  width: number;
  canvasWidth: number;
  nodeHeight: number;
}

// Where each node goes. Wide canvases use three columns, phones use two.
function place(id: NodeId, { canvasWidth }: Layout, compact: boolean) {
  if (compact) {
    const [column, row] = NODES[id].compact;
    const width = canvasWidth / 2 - 22;
    return {
      left: column === 0 ? 14 : canvasWidth - 14 - width,
      top: 16 + row * 118,
      width,
    };
  }
  const [column, row] = NODES[id].wide;
  return { left: 24 + column * 198, top: 28 + row * 152, width: 164 };
}

export default function FaultDemo() {
  const [state, dispatch] = useReducer(scenarioReducer, DRAFT);
  const [step, setStep] = useState<StepId>("draft");
  const [pressed, setPressed] = useState(false);
  const [layout, setLayout] = useState<Layout>({
    width: 0,
    canvasWidth: 0,
    nodeHeight: 0,
  });
  const frameRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const clockRef = useRef<HTMLTimeElement>(null);
  const sparkRef = useRef<SVGPolylineElement>(null);
  const dotsRef = useRef<SVGSVGElement>(null);
  const startedAt = useRef<number | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const compact = layout.width < 600;
  const label = formatP95(state);
  const hot = state.running && (state.p95 === null || state.p95 > HOT_P95);

  function now() {
    startedAt.current ??= performance.now();
    const seconds =
      Math.floor((performance.now() - startedAt.current) / 1000) +
      CLOCK_OFFSET_SECONDS;
    return `${pad(Math.floor(seconds / 60))}:${pad(seconds % 60)}`;
  }

  function cancelPending() {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  }

  function later(ms: number, action: () => void) {
    timers.current.push(setTimeout(action, prefersReducedMotion() ? 0 : ms));
  }

  function inject(id: NodeId) {
    cancelPending();
    dispatch({ type: "inject", id, at: now() });
    later(550, () => dispatch({ type: "spread", at: now() }));
  }

  function stop() {
    cancelPending();
    dispatch({ type: "stop", at: now() });
    later(1600, () => dispatch({ type: "recovered", at: now() }));
  }

  function press() {
    setPressed(true);
    setTimeout(() => setPressed(false), 140);
    if (!state.running) dispatch({ type: "run", at: now() });
    else if (state.failed) stop();
    else inject(state.selected ?? "db");
  }

  // Scrolling tells the story. The visitor can take over at any step.
  const enterStep = useEffectEvent((id: StepId) => {
    if (id === step) return;
    setStep(id);
    cancelPending();
    switch (id) {
      case "draft":
        dispatch({ type: "draft" });
        break;
      case "running":
        dispatch({ type: "run", at: now() });
        dispatch({ type: "select", id: null });
        break;
      case "failed":
        if (!state.running) dispatch({ type: "run", at: now() });
        dispatch({ type: "select", id: "db" });
        later(250, () => inject("db"));
        break;
      case "recover":
        if (!state.failed) inject("db");
        later(300, stop);
        break;
      case "live":
        if (!state.running) dispatch({ type: "run", at: now() });
        if (state.failed) stop();
        else dispatch({ type: "recovered", at: now() });
        dispatch({ type: "select", id: "cache" });
        break;
    }
  });

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        const entered = entries.find((entry) => entry.isIntersecting);
        if (entered) {
          enterStep((entered.target as HTMLElement).dataset.step as StepId);
        }
      },
      { rootMargin: "-46% 0px -46% 0px" },
    );
    textRef.current
      ?.querySelectorAll("[data-step]")
      .forEach((element) => observer.observe(element));
    const pending = timers;
    return () => {
      observer.disconnect();
      pending.current.forEach(clearTimeout);
    };
  }, []);

  useLayoutEffect(() => {
    const frame = frameRef.current!;
    const canvas = canvasRef.current!;
    const measure = () =>
      setLayout({
        width: frame.clientWidth,
        canvasWidth: canvas.clientWidth,
        nodeHeight:
          canvas.querySelector<HTMLElement>(".node")?.offsetHeight ?? 0,
      });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  // Requests run along the working connections, and the sparkline and the clock follow the run.
  const samples = useRef<number[]>(Array.from({ length: SAMPLES }, () => 0));
  const animate = useEffectEvent((time: number, takeSample: boolean) => {
    dotsRef.current
      ?.querySelectorAll<SVGGElement>("g[data-state]")
      .forEach((group) => {
        const status = group.dataset.state;
        const moving = status === "healthy" || status === "degraded";
        const path = group.querySelector("path")!;
        const length = moving ? path.getTotalLength() : 0;
        const speed = status === "degraded" ? 0.22 : 0.55;
        group.querySelectorAll("circle").forEach((dot, index) => {
          if (!length || prefersReducedMotion()) {
            dot.setAttribute("opacity", "0");
            return;
          }
          const progress =
            ((time / 1000) * speed * (132 / Math.max(60, length)) +
              index * 0.5) %
            1;
          const point = path.getPointAtLength(length * progress);
          dot.setAttribute("cx", String(point.x));
          dot.setAttribute("cy", String(point.y));
          dot.setAttribute(
            "opacity",
            String(Math.sin(Math.PI * progress) * 0.9),
          );
        });
      });
    if (!takeSample) return;
    const target = state.running ? (state.p95 ?? 5200) : 0;
    const previous = samples.current.at(-1)!;
    const noise = state.running
      ? (Math.random() - 0.5) * Math.max(14, target * 0.06)
      : 0;
    samples.current = [
      ...samples.current.slice(1),
      previous + (target - previous) * 0.35 + noise,
    ];
    const top = Math.max(600, ...samples.current) * 1.1;
    sparkRef.current?.setAttribute(
      "points",
      samples.current
        .map(
          (value, index) =>
            `${(index / (SAMPLES - 1)) * 180},${34 - (Math.max(0, value) / top) * 32}`,
        )
        .join(" "),
    );
    if (state.running && clockRef.current) {
      clockRef.current.textContent = `00:${now()}`;
    }
  });

  useEffect(() => {
    let frame = 0;
    let sampledAt = 0;
    const tick = (time: number) => {
      const takeSample = time - sampledAt > 160;
      if (takeSample) sampledAt = time;
      animate(time, takeSample);
      frame = requestAnimationFrame(tick);
    };
    const observer = new IntersectionObserver(([entry]) => {
      cancelAnimationFrame(frame);
      if (entry.isIntersecting) frame = requestAnimationFrame(tick);
    });
    observer.observe(frameRef.current!);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);

  function connectionPath([from, to]: [NodeId, NodeId]) {
    const a = place(from, layout, compact);
    const b = place(to, layout, compact);
    if (a.top === b.top) {
      const [left, right] = a.left < b.left ? [a, b] : [b, a];
      const y = a.top + layout.nodeHeight / 2;
      return `M${left.left + left.width} ${y}L${right.left} ${y}`;
    }
    const [upper, lower] = a.top < b.top ? [a, b] : [b, a];
    const x = a.left + a.width / 2;
    return `M${x} ${upper.top + layout.nodeHeight}L${x} ${lower.top}`;
  }

  let action = "Run";
  let status = "Draft · revision 14";
  if (state.running) {
    action = state.failed ? "Stop fault" : "Inject fault";
    status = state.failed ? "Fault active" : "Running";
  }

  return (
    <section className="demo wrap" id="demo" aria-labelledby="demo-heading">
      <div className="columns">
        <div className="demo-text" ref={textRef}>
          <h2 className="head" id="demo-heading" data-reveal>
            Watch one fault spread
          </h2>
          {STEPS.map(({ id, title, text }) => (
            <div
              key={id}
              className={`step ${id === step ? "is-active" : ""}`}
              data-step={id}
            >
              <h3>{title}</h3>
              <p>{text}</p>
            </div>
          ))}
        </div>

        <div className="demo-stage">
          <div
            ref={frameRef}
            className={`ifx ${compact ? "is-compact" : ""} ${!compact && layout.width < 780 ? "no-side" : ""}`}
            data-mode={state.running ? "running" : "draft"}
            data-armed={state.failed ? "" : undefined}
            role="group"
            aria-label="Example scenario: Black Friday peak"
          >
            <div className="ifx-bar">
              <span className="ifx-crumb">
                <span>Checkout / </span>
                <b>Black Friday peak</b>
              </span>
              <span className="ifx-run">
                <i />
                <span className="ifx-status">{status}</span>
                <time
                  className="ifx-clock"
                  ref={clockRef}
                  hidden={!state.running}
                >
                  00:00:00
                </time>
                <small className={hot ? "hot" : undefined}>
                  {state.running && `p95 ${label}`}
                </small>
              </span>
              <button
                className={`ifx-btn ${pressed ? "is-pressed" : ""}`}
                type="button"
                aria-label={action}
                onClick={press}
              >
                <span data-l="inject">
                  <ZapIcon className="ico" />
                  Inject fault
                </span>
                <span data-l="run">
                  <PlayIcon className="ico" />
                  Run
                </span>
                <span data-l="stop">
                  <RotateCwIcon className="ico" />
                  Stop fault
                </span>
              </button>
            </div>
            <div className="ifx-side" aria-hidden="true">
              <p>Components</p>
              <ul>
                {TYPES.map((type) => (
                  <li key={type}>
                    <ComponentIcon
                      type={type}
                      className="size-5 bg-transparent text-muted-foreground"
                    />
                    {formatComponentType(type)}
                  </li>
                ))}
              </ul>
            </div>
            <div className="ifx-canvas" ref={canvasRef}>
              <svg className="ifx-edges" ref={dotsRef} aria-hidden="true">
                {DEPENDENCIES.map((dependency) => {
                  const path = connectionPath(dependency);
                  return (
                    <g
                      key={dependency.join("-")}
                      className="e"
                      data-state={connectionState(state, dependency)}
                    >
                      <path className="e-rest" d={path} />
                      <path className="e-hot" d={path} />
                      <path className="e-broken" d={path} />
                      <circle r="2.2" opacity="0" />
                      <circle r="2.2" opacity="0" />
                    </g>
                  );
                })}
              </svg>
              {NODE_IDS.map((id) => {
                const node = NODES[id];
                const health = state.health[id];
                return (
                  <button
                    key={id}
                    type="button"
                    className={`node ${health === "failed" ? "is-shake" : ""}`}
                    style={place(id, layout, compact)}
                    data-health={health}
                    aria-pressed={state.selected === id}
                    aria-label={`${formatComponentType(node.type)} ${node.name}, ${STATE_WORDS[health]}`}
                    onClick={() => dispatch({ type: "toggle", id })}
                  >
                    <span className="node-head">
                      <ComponentIcon type={node.type} className="node-icon" />
                      <span className="node-names">
                        <span className="node-type">
                          {formatComponentType(node.type)}
                        </span>
                        <span className="node-name">{node.name}</span>
                      </span>
                    </span>
                    <span className="node-foot">
                      <span className="node-config">
                        <span>{node.setting[0]}</span>
                        <span>{node.setting[1]}</span>
                      </span>
                      <span className="node-state">
                        <StatusIcon tone={health} />
                        {STATE_WORDS[health]}
                      </span>
                    </span>
                  </button>
                );
              })}
              <div className="metric" data-hot={hot ? "" : undefined}>
                <div className="metric-top">
                  <span>catalog p95</span>
                  <span>
                    {status === "Running"
                      ? "last 30 s"
                      : status.split(" · ")[0].toLowerCase()}
                  </span>
                </div>
                <div className="metric-value">
                  <RollingSeconds key={String(state.running)} label={label} />
                </div>
                <svg
                  viewBox="0 0 180 34"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <polyline ref={sparkRef} points="" />
                </svg>
              </div>
            </div>
            <div className="ifx-log" role="log" aria-label="Example events">
              {state.log.map((line) => (
                <div key={line.id} data-k={line.tone}>
                  <time>{line.at}</time>
                  <b>{line.what}</b>
                  <span>{line.detail}</span>
                </div>
              ))}
            </div>
          </div>
          <p className="stage-note">{state.note}</p>
        </div>
      </div>
    </section>
  );
}

// Rolls from one reading to the next. Words such as "errors" change at once.
function RollingSeconds({ label }: Readonly<{ label: string }>) {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef(label);

  useEffect(() => {
    const element = ref.current!;
    const from = parseFloat(shown.current);
    const to = parseFloat(label);
    shown.current = label;
    if (prefersReducedMotion() || Number.isNaN(from) || Number.isNaN(to))
      return;
    const start = performance.now();
    let frame = 0;
    const roll = (time: number) => {
      const progress = Math.min(1, Math.max(0, (time - start) / 900));
      const eased = 1 - Math.pow(1 - progress, 4);
      element.textContent =
        progress < 1 ? `${(from + (to - from) * eased).toFixed(2)} s` : label;
      if (progress < 1) frame = requestAnimationFrame(roll);
    };
    frame = requestAnimationFrame(roll);
    return () => cancelAnimationFrame(frame);
  }, [label]);

  return (
    <span ref={ref} key={label}>
      {label}
    </span>
  );
}
