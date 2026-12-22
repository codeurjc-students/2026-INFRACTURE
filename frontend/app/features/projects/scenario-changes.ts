import {
  formatComponentType,
  formatProfile,
} from "~/features/scenario-canvas/components/component-icon";
import type { PublicScenarioGraphDTO } from "~/features/scenario-canvas/model/PublicScenarioGraphDTO";

function countTypes(graph: PublicScenarioGraphDTO) {
  const counts = new Map<string, number>();
  for (const { type } of graph.components)
    counts.set(type, (counts.get(type) ?? 0) + 1);
  return counts;
}

const several = (count: number, type: string) =>
  count === 1
    ? formatComponentType(type)
    : `${count}\u00a0×\u00a0${formatComponentType(type)}`;

// The blocks of a design, such as "2 × HTTP Service, Redis".
export function composition(graph: PublicScenarioGraphDTO) {
  if (graph.components.length === 0) return "Empty canvas";
  return [...countTypes(graph)]
    .map(([type, count]) => several(count, type))
    .join(", ");
}

const UNITS: [suffix: string, unit: string][] = [
  ["Ms", " ms"],
  ["Seconds", " s"],
  ["Percent", "%"],
];

// responseDelayMs, 20, 200 reads as "Response delay 20 → 200 ms".
function parameterChange(name: string, before: number, after: number) {
  const [suffix, unit] = UNITS.find(([end]) => name.endsWith(end)) ?? ["", ""];
  const words = name
    .slice(0, name.length - suffix.length)
    .replace(/([A-Z])/g, " $1")
    .toLowerCase();
  return `${words.charAt(0).toUpperCase()}${words.slice(1)} ${before} → ${after}${unit}`;
}

// What someone changed to get from one scenario to the next: blocks added and removed, the load
// and the parameters. Blocks of the same type are compared in the order they were added.
export function changesFrom(
  base: PublicScenarioGraphDTO,
  graph: PublicScenarioGraphDTO,
): string[] {
  const before = countTypes(base);
  const after = countTypes(graph);
  const changes: string[] = [];
  for (const type of new Set([...before.keys(), ...after.keys()])) {
    const difference = (after.get(type) ?? 0) - (before.get(type) ?? 0);
    if (difference > 0) changes.push(`+ ${several(difference, type)}`);
    if (difference < 0) changes.push(`− ${several(-difference, type)}`);
  }
  const from = base.workload?.parameters ?? {};
  const to = graph.workload?.parameters ?? {};
  if (
    from.requestsPerSecond !== undefined &&
    to.requestsPerSecond !== undefined &&
    from.requestsPerSecond !== to.requestsPerSecond
  )
    changes.push(`${from.requestsPerSecond} → ${to.requestsPerSecond} req/s`);
  for (const name of Object.keys(to)) {
    if (name === "requestsPerSecond" || from[name] === undefined) continue;
    if (from[name] !== to[name])
      changes.push(parameterChange(name, from[name], to[name]));
  }
  for (const type of after.keys()) {
    const old = base.components.filter((c) => c.type === type);
    graph.components
      .filter((c) => c.type === type)
      .forEach((component, i) => {
        const match = old[i];
        if (!match) return;
        if (
          match.profile &&
          component.profile &&
          match.profile !== component.profile
        )
          changes.push(
            `${formatProfile(match.profile)} → ${formatProfile(component.profile)}`,
          );
        for (const [name, value] of Object.entries(component.parameters)) {
          const previous = match.parameters[name];
          if (previous !== undefined && previous !== value)
            changes.push(parameterChange(name, previous, value));
        }
      });
  }
  return [...new Set(changes)];
}
