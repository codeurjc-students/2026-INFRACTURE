package es.codeurjc.infracture.project.api;

import java.util.List;

// Public read-only projection of a complete scenario graph, excluding validation issues, private and execution data.
public record PublicScenarioGraphDTO(
        int revision,
        List<ComponentDTO> components,
        List<ConnectionDTO> connections,
        WorkloadDTO workload) {
}
