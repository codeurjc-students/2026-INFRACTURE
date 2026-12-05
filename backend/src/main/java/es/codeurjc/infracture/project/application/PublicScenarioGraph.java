package es.codeurjc.infracture.project.application;

import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.project.domain.Connection;
import es.codeurjc.infracture.project.domain.Workload;
import java.util.List;
import java.util.Map;
import java.util.UUID;

// Complete public read-only projection of a scenario graph, limited to recognized domain fields.
public record PublicScenarioGraph(
        int revision,
        List<PublicComponent> components,
        List<Connection> connections,
        Workload workload) {

    public record PublicComponent(
            UUID key,
            String templateKey,
            ComponentType type,
            String name,
            double positionX,
            double positionY,
            String profile,
            Map<String, Integer> parameters) {
    }
}
