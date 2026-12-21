import { useEffect, useRef, useState } from "react";
import { formatComponentType } from "~/features/scenario-canvas/components/component-icon";
import { StatusIcon } from "~/features/scenario-canvas/components/status-icon";
import { MachineStage, runStages, type MachineState } from "../machine-stage";
import { MACHINES } from "../machines";
import { prefersReducedMotion } from "../use-reveal";

const PARTS: { type: string; text: string }[] = [
  {
    type: "HTTP_SERVICE",
    text: "Answers requests and calls whatever it depends on.",
  },
  {
    type: "WORKER",
    text: "Takes jobs from a queue and writes the result.",
  },
  {
    type: "POSTGRESQL",
    text: "A real database that starts every run with the same data.",
  },
  {
    type: "REDIS",
    text: "A cache. Lose it and see who was relying on it.",
  },
  {
    type: "RABBITMQ",
    text: "A queue that holds the work while nobody takes it.",
  },
  {
    type: "LOAD_BALANCER",
    text: "Spreads the traffic and skips the replicas that are down.",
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
        item.querySelector<SVGSVGElement>(".ill")!,
        MACHINES[type](),
        (state) => setStates((current) => ({ ...current, [type]: state })),
        reduceMotion,
      );
    });
    stages.current = mounted;
    const stop = reduceMotion ? undefined : runStages(mounted);
    return () => {
      stop?.();
      mounted.forEach((stage) => stage.destroy());
    };
  }, []);

  return (
    <>
      <Gradients />
      <ul className="parts" aria-label="Component types" ref={listRef}>
        {PARTS.map(({ type, text }, index) => {
          const name = formatComponentType(type);
          const state = states[type] ?? "healthy";
          return (
            <li key={type} className="part" data-state={state}>
              {/* The name below does the same for keyboards and screen readers. */}
              <svg
                className="ill"
                viewBox="10 16 500 212"
                aria-hidden="true"
                onClick={(event) =>
                  stages.current[index].click(event.target as Element)
                }
              />
              <h3>
                <button
                  type="button"
                  aria-label={
                    state === "healthy"
                      ? `Break ${name}`
                      : `${name}: ${WORDS[state]}`
                  }
                  onClick={() => stages.current[index].fail()}
                >
                  {name}
                </button>
                {state !== "healthy" && (
                  <span className="word" aria-hidden="true">
                    <StatusIcon tone={state} className="ico" />
                    {WORDS[state]}
                  </span>
                )}
              </h3>
              <p>{text}</p>
            </li>
          );
        })}
      </ul>
    </>
  );
}

// Shared by the six drawings: light from the top left over dark metal.
function Gradients() {
  return (
    <svg width="0" height="0" className="absolute" aria-hidden="true">
      <defs>
        <linearGradient id="ill-face" x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#62627f" />
          <stop offset=".5" stopColor="#47475f" />
          <stop offset="1" stopColor="#37374b" />
        </linearGradient>
        <linearGradient id="ill-side" x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#2b2850" />
          <stop offset="1" stopColor="#191731" />
        </linearGradient>
        <linearGradient id="ill-cyl" x1="0" y1="0" x2="1" y2="0">
          <stop stopColor="#63637f" />
          <stop offset=".3" stopColor="#54546e" />
          <stop offset=".66" stopColor="#3b3b51" />
          <stop offset="1" stopColor="#252240" />
        </linearGradient>
        <linearGradient id="ill-top" x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#7c7c99" />
          <stop offset="1" stopColor="#585872" />
        </linearGradient>
        <radialGradient id="ill-amb">
          <stop stopColor="#5a2c97" stopOpacity=".3" />
          <stop offset="1" stopColor="#0f0f19" stopOpacity="0" />
        </radialGradient>
      </defs>
    </svg>
  );
}
