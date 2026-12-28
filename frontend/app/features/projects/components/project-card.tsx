import { useState } from "react";
import { Link } from "react-router";
import {
  getGraph,
  getPublicGraph,
} from "~/features/scenario-canvas/api/graph-service";
import { formatDate } from "../details-form-data";
import type { ProjectDTO } from "../model/ProjectDTO";
import type { ShownScenarioDTO } from "../model/PublicProjectDTO";
import { useGraph } from "../use-graph";
import ArchitectureSketch, { LoadMeter } from "./architecture-sketch";
import FoundScenario from "./found-scenario";
import { StarCount } from "./star-button";

// A project on a profile: the design Discover shows, at rest until it is pointed at. Its owner opens it to
// work on it, and anyone else to look.
export default function ProjectCard({
  project,
  scenario,
  own = false,
}: {
  project: ProjectDTO;
  // The one a search found. Without it, the cover.
  scenario?: ShownScenarioDTO | null;
  own?: boolean;
}) {
  const scenarioId = scenario?.id ?? project.coverScenarioId;
  const graph = useGraph(
    project.id,
    scenarioId,
    true,
    own ? getGraph : getPublicGraph,
  );
  const [live, setLive] = useState(false);
  const empty = scenarioId === null || graph?.components.length === 0;

  return (
    <Link
      to={`/${own ? "projects" : "discover"}/${project.id}`}
      onPointerEnter={() => setLive(true)}
      onPointerLeave={() => setLive(false)}
      onFocus={() => setLive(true)}
      onBlur={() => setLive(false)}
      className="group flex h-full flex-col overflow-hidden rounded-xl border bg-card text-foreground no-underline outline-none focus-visible:ring-3 focus-visible:ring-ring/50 motion-safe:transition-[scale] motion-safe:duration-150 motion-safe:active:scale-[0.985]"
    >
      <div className="relative grid aspect-2/1 shrink-0 place-items-center border-b bg-background bg-[radial-gradient(var(--border)_1px,transparent_1px)] bg-size-[24px_24px]">
        {graph && !empty && (
          <ArchitectureSketch
            graph={graph}
            live={live}
            compact
            className="absolute inset-6 h-[calc(100%-3rem)] w-[calc(100%-3rem)]"
          />
        )}
        {(empty || graph === null) && (
          <p className="type-body text-muted-foreground">
            {empty
              ? "Nothing on the canvas yet"
              : "This design could not be loaded"}
          </p>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-1.5 px-5 py-4">
        <h3 className="font-display text-2xl leading-[1.15] font-[640] tracking-[-0.025em] [overflow-wrap:anywhere]">
          {project.name}
        </h3>
        {project.description && (
          <p className="line-clamp-2 type-body text-muted-foreground">
            {project.description}
          </p>
        )}
        <FoundScenario project={project} scenario={scenario} />
        <div className="mt-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 pt-2 type-small text-muted-foreground">
          {project.publishedAt && (
            <span>Published {formatDate(project.publishedAt)}</span>
          )}
          <span className="flex items-center gap-3">
            <LoadMeter graph={graph} />
            {project.visibility === "PUBLIC" && (
              <StarCount count={project.starCount} />
            )}
          </span>
        </div>
      </div>
    </Link>
  );
}
