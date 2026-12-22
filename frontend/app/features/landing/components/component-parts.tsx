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
  );
}
