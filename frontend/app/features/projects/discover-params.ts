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
};

export function parseDiscover(params: URLSearchParams): DiscoverParams {
  const q = params.get("q")?.trim() ?? "";
  const sort = params.get("sort");
  return {
    // Searching or sorting only makes sense on the list, so a link with either opens it.
    view: params.get("view") === "search" || q || sort ? "search" : "foryou",
    q,
    sort:
      sort === "name" || sort === "load" || sort === "stars" ? sort : "recent",
    blocks: params
      .getAll("blocks")
      .filter((type) => BLOCKS.includes(type))
      .slice(0, MAX_BLOCKS),
  };
}

export function discoverPath({ view, q, sort, blocks }: DiscoverParams) {
  const params = new URLSearchParams();
  if (view === "search") {
    params.set("view", view);
    if (q.trim()) params.set("q", q.trim());
    if (sort !== "recent") params.set("sort", sort);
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
