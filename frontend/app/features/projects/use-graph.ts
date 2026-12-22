import { useEffect, useState } from "react";
import { getPublicGraph } from "~/features/scenario-canvas/api/graph-service";
import type { PublicScenarioGraphDTO } from "~/features/scenario-canvas/model/PublicScenarioGraphDTO";

type LoadedGraph = {
  scenarioId: number;
  graph: PublicScenarioGraphDTO | null;
};

// The design of a scenario, once it is wanted. While another one loads, the previous one stays.
// A null graph is one that could not be loaded.
export function useGraph(
  projectId: number,
  scenarioId: number | null,
  wanted = true,
  read: (
    projectId: string,
    scenarioId: string,
  ) => Promise<PublicScenarioGraphDTO> = getPublicGraph,
) {
  const [loaded, setLoaded] = useState<LoadedGraph | null>(null);
  const missing = scenarioId !== null && loaded?.scenarioId !== scenarioId;

  useEffect(() => {
    if (!wanted || !missing) return;
    let live = true;
    const show = (graph: PublicScenarioGraphDTO | null) => {
      if (live) setLoaded({ scenarioId, graph });
    };
    read(String(projectId), String(scenarioId)).then(show, () => show(null));
    return () => {
      live = false;
    };
  }, [projectId, scenarioId, wanted, missing, read]);

  return loaded?.graph;
}
