import type { ComponentTemplateDTO } from "~/features/component-catalogue/model/ComponentTemplateDTO";
import { formatComponentType } from "~/features/scenario-canvas/components/component-icon";
import type { PublicScenarioGraphDTO } from "~/features/scenario-canvas/model/PublicScenarioGraphDTO";
import { NAME_MAX_LENGTH } from "./details-form-data";

const COPY_SUFFIX = " (copy)";
const COPY_SUFFIX_LENGTH = [...COPY_SUFFIX].length;

export function codePointLength(value: string): number {
  return [...value].length;
}

function truncateCodePoints(value: string, maxCodePoints: number): string {
  const points = [...value];
  return points.length <= maxCodePoints
    ? value
    : points.slice(0, maxCodePoints).join("");
}

export function defaultCopyName(
  originalName: string,
  sameProject: boolean,
): string {
  const base = originalName.trim();
  if (!sameProject) {
    return truncateCodePoints(base, NAME_MAX_LENGTH);
  }
  if (codePointLength(base) + COPY_SUFFIX_LENGTH <= NAME_MAX_LENGTH) {
    return `${base}${COPY_SUFFIX}`;
  }
  const prefix = truncateCodePoints(
    base,
    NAME_MAX_LENGTH - COPY_SUFFIX_LENGTH,
  ).trimEnd();
  return `${prefix}${COPY_SUFFIX}`;
}

// Returns unique sorted component type names whose template is missing from the enabled catalogue.
// When either graph or catalogue failed to load (null/undefined), returns [] so the server stays authoritative.
export function disabledTemplateNames(
  graph: Pick<PublicScenarioGraphDTO, "components"> | null | undefined,
  templates: Pick<ComponentTemplateDTO, "key">[] | null | undefined,
): string[] {
  if (!graph || !templates) {
    return [];
  }
  const enabled = new Set(templates.map((template) => template.key));
  const disabled = new Set<string>();
  for (const component of graph.components) {
    if (!enabled.has(component.templateKey)) {
      disabled.add(formatComponentType(component.type));
    }
  }
  return [...disabled].sort((a, b) => a.localeCompare(b));
}

export function disabledCopyReason(disabledNames: string[]): string | null {
  return disabledNames.length === 0
    ? null
    : `Disabled: ${disabledNames.join(", ")}`;
}

export function loginRedirectPath(returnTo: string): string {
  return `/login?${new URLSearchParams({ redirectTo: returnTo })}`;
}
