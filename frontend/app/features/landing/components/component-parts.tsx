import { useEffect, useRef, useState, type CSSProperties } from "react";
import { formatComponentType } from "~/features/scenario-canvas/components/component-icon";
import { MachineStage, runStages, type MachineState } from "../machine-stage";
import { MACHINES } from "../machines";
import { prefersReducedMotion } from "../use-reveal";

const PARTS: { type: string; text: string }[] = [
  {
    type: "HTTP_SERVICE",
    text: "An API that answers requests and calls whatever it depends on. You set its latency and error rate.",
  },
  {
    type: "WORKER",
    text: "Takes jobs from a queue and writes the result. Concurrency decides how fast a backlog drains.",
  },
  {
    type: "POSTGRESQL",
    text: "A real database, seeded with rows Infracture controls, so every run starts from the same data.",
  },
  {
    type: "REDIS",
    text: "A cache with no persistence. Lose it and find out who was quietly relying on it.",
  },
  {
    type: "RABBITMQ",
    text: "A broker with one controlled queue. Queue depth on the canvas comes straight from it.",
  },
  {
    type: "LOAD_BALANCER",
    text: "Spreads traffic across replicas and stops sending to the ones that fail their health check. Click one replica to fail only that one.",
  },
];

const WORDS: Record<MachineState, string> = {
  healthy: "Healthy",
  degraded: "Degraded",
  failed: "Failed",
  recovering: "Recovering",
};

export default function ComponentParts() {
  const listRef = useRef<HTMLUListElement>(null);
  const stages = useRef<MachineStage[]>([]);
  const [states, setStates] = useState<Record<string, MachineState>>({});

  useEffect(() => {
    const reduceMotion = prefersReducedMotion();
    const mounted = [...listRef.current!.children].map((item, index) => {
      const { type } = PARTS[index];
      return new MachineStage(
        item as HTMLElement,
        item.querySelector("svg")!,
        MACHINES[type](),
        (state) => setStates((current) => ({ ...current, [type]: state })),
        reduceMotion,
      );
    });
    stages.current = mounted;
    const stopStages = reduceMotion ? undefined : runStages(mounted);
    return () => {
      stopStages?.();
      mounted.forEach((stage) => stage.destroy());
    };
  }, []);

  return (
    <div className="catalog-canvas">
      <Gradients />
      <ul className="parts" aria-label="Component types" ref={listRef}>
        {PARTS.map(({ type, text }, index) => {
          const name = formatComponentType(type);
          const state = states[type] ?? "healthy";
          return (
            <li
              key={type}
              className="part"
              data-state={state}
              style={{ "--i": index } as CSSProperties}
            >
              {/* The button below does the same for keyboards and screen readers. */}
              <div
                className="stage"
                aria-hidden="true"
                onClick={(event) =>
                  stages.current[index].click(event.target as Element)
                }
              >
                <svg
                  className="ill"
                  viewBox="0 0 520 250"
                  preserveAspectRatio="xMidYMid meet"
                />
              </div>
              <div className="body">
                <div className="title">
                  <h3>{name}</h3>
                  <button
                    className="chip"
                    type="button"
                    aria-label={
                      state === "healthy"
                        ? `Break ${name}`
                        : `${name}: ${WORDS[state]}`
                    }
                    onClick={() => stages.current[index].fail()}
                  >
                    <span className="on-rest">{WORDS[state]}</span>
                    <span className="on-hover">Break it</span>
                  </button>
                </div>
                <p>{text}</p>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// Shared by the six drawings: light from the top left over dark metal.
function Gradients() {
  return (
    <svg width="0" height="0" className="absolute" aria-hidden="true">
      <defs>
        <linearGradient id="ill-face" x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#3a3a48" />
          <stop offset=".5" stopColor="#2a2a37" />
          <stop offset="1" stopColor="#22222e" />
        </linearGradient>
        <linearGradient id="ill-side" x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#20202b" />
          <stop offset="1" stopColor="#13131c" />
        </linearGradient>
        <linearGradient id="ill-cyl" x1="0" y1="0" x2="1" y2="0">
          <stop stopColor="#3b3b4a" />
          <stop offset=".3" stopColor="#33333f" />
          <stop offset=".66" stopColor="#252530" />
          <stop offset="1" stopColor="#16161e" />
        </linearGradient>
        <linearGradient id="ill-top" x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#474758" />
          <stop offset="1" stopColor="#30303d" />
        </linearGradient>
        <radialGradient id="ill-amb">
          <stop stopColor="#62627a" stopOpacity=".16" />
          <stop offset="1" stopColor="#0f0f19" stopOpacity="0" />
        </radialGradient>
      </defs>
    </svg>
  );
}
