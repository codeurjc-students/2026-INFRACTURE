import { Link } from "react-router";
import ComponentIcon, {
  formatComponentType,
} from "~/features/scenario-canvas/components/component-icon";
import { formatDate } from "../details-form-data";
import { blocksOf } from "../discover-params";
import type { PublicProjectDTO } from "../model/PublicProjectDTO";
import { useGraph } from "../use-graph";
import ArchitectureSketch, { LoadMeter } from "./architecture-sketch";
import FoundScenario from "./found-scenario";
import { StarCount } from "./star-button";

const numberFormat = new Intl.NumberFormat("en-GB");

// A published project as one line of the list: its design, what it uses and the load it takes.
export default function DiscoverRow({
  project,
  blocks,
  trending = false,
  showAuthorOnMobile = false,
}: {
  project: PublicProjectDTO;
  blocks: string[];
  trending?: boolean;
  showAuthorOnMobile?: boolean;
}) {
  const scenario = project.shownScenario;
  const graph = useGraph(project.id, scenario?.id ?? null);
  const types = graph ? blocksOf(graph) : [];
  const empty = scenario === null || graph?.components.length === 0;

  return (
    <Link
      to={`/discover/${project.id}`}
      className="-mx-3 grid grid-cols-[7.5rem_minmax(0,1fr)] items-center gap-x-5 gap-y-1 rounded-lg px-3 py-3 text-foreground no-underline outline-none focus-visible:ring-3 focus-visible:ring-ring/50 pointer-fine:hover:bg-card md:grid-cols-[9rem_minmax(0,1fr)_auto_10rem]"
    >
      <span className="row-span-2 grid aspect-2/1 place-items-center rounded-lg border bg-background p-2 md:row-span-1">
        {graph && !empty && (
          <ArchitectureSketch
            graph={graph}
            compact
            highlight={blocks.length ? blocks : undefined}
            className="max-h-full w-full"
          />
        )}
        {empty && (
          <span className="type-caption text-muted-foreground">Empty</span>
        )}
      </span>
      <div className="flex min-w-0 flex-col">
        <h2 className="truncate type-title font-semibold">{project.name}</h2>
        <span className="truncate type-body text-muted-foreground">
          {project.description}
        </span>
        {showAuthorOnMobile && (
          <span className="truncate type-small text-muted-foreground md:hidden">
            {project.author.displayName}
          </span>
        )}
        <FoundScenario project={project} scenario={scenario} />
      </div>
      <span className="col-start-2 flex flex-wrap items-center gap-x-3 gap-y-1 md:col-start-auto">
        {types.length > 0 && (
          <span className="flex items-center gap-1">
            {types.map((type) => (
              <span key={type} title={formatComponentType(type)}>
                <ComponentIcon
                  type={type}
                  className="size-6 rounded-md [&_svg]:size-3.5"
                />
              </span>
            ))}
            <span className="sr-only">
              Uses {types.map(formatComponentType).join(", ")}
            </span>
          </span>
        )}
        <LoadMeter graph={graph} className="text-muted-foreground" />
        <StarCount count={project.starCount} />
        {trending && project.recentStarCount > 0 && (
          <span className="type-small whitespace-nowrap text-foreground tabular-nums">
            <span aria-hidden="true">
              +{numberFormat.format(project.recentStarCount)} in 30d
            </span>
            <span className="sr-only">
              {numberFormat.format(project.recentStarCount)} new in the last 30
              days
            </span>
          </span>
        )}
      </span>
      <span className="hidden flex-col items-end type-small text-muted-foreground md:flex">
        <span className="max-w-full truncate">
          {project.author.displayName}
        </span>
        {project.publishedAt && (
          <span className="tabular-nums">
            {formatDate(project.publishedAt)}
          </span>
        )}
      </span>
    </Link>
  );
}
