import type { PublicScenarioGraphDTO } from "~/features/scenario-canvas/model/PublicScenarioGraphDTO";
import type { PublicProjectSort } from "./model/ProjectDTO";

export const BLOCKS = [
  "LOAD_BALANCER",
  "HTTP_SERVICE",
  "WORKER",
  "RABBITMQ",
  "REDIS",
  "POSTGRESQL",
];
export const MAX_BLOCKS = 4;

export type DiscoverView = "foryou" | "search";

export type DiscoverParams = {
  view: DiscoverView;
  q: string;
  sort: PublicProjectSort;
  blocks: string[];
  following: boolean;
};

export function parseDiscover(params: URLSearchParams): DiscoverParams {
  const q = params.get("q")?.trim() ?? "";
  const sort = params.get("sort");
  const following = params.get("following") === "true";
  return {
    // Searching, sorting or filtering by followed authors only makes sense on the list.
    view:
      params.get("view") === "search" || q || sort || following
        ? "search"
        : "foryou",
    q,
    sort:
      sort === "trending" ||
      sort === "name" ||
      sort === "load" ||
      sort === "stars"
        ? sort
        : "recent",
    blocks: params
      .getAll("blocks")
      .filter((type) => BLOCKS.includes(type))
      .slice(0, MAX_BLOCKS),
    following,
  };
}

export function discoverPath({
  view,
  q,
  sort,
  blocks,
  following,
}: DiscoverParams) {
  const params = new URLSearchParams();
  if (view === "search") {
    params.set("view", view);
    if (q.trim()) params.set("q", q.trim());
    if (sort !== "recent") params.set("sort", sort);
    if (following) params.set("following", "true");
  }
  blocks.forEach((type) => params.append("blocks", type));
  const search = params.toString();
  return search ? `/discover?${search}` : "/discover";
}

export function blocksOf(graph: PublicScenarioGraphDTO) {
  return BLOCKS.filter((type) =>
    graph.components.some((component) => component.type === type),
  );
}
