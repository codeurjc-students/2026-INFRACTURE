package es.codeurjc.infracture.catalog.application;

import es.codeurjc.infracture.catalog.domain.Capability;
import es.codeurjc.infracture.catalog.domain.ParameterContract;
import es.codeurjc.infracture.catalog.domain.WorkloadContract;
import es.codeurjc.infracture.catalog.domain.WorkloadProfileDefinition;
import java.util.List;
import java.util.Map;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;

// Repeated reads of a small item set (1..datasetSize) to exercise stateful reads and caches.
// datasetSize is bounded by the 100 initial items seeded by demo-app (ItemStore.INITIAL_ITEMS).
@Component
@Order(20)
public class RepeatedReadDefinition implements WorkloadProfileDefinition {

    private static final WorkloadContract CONTRACT = new WorkloadContract("REPEATED_READ", 1, List.of(
            new ParameterContract("requestsPerSecond", 1, 50),
            new ParameterContract("virtualUsers", 1, 20),
            new ParameterContract("durationSeconds", 10, 600),
            new ParameterContract("datasetSize", 1, 100)),
            List.of(Capability.HTTP, Capability.RESOURCE_READ),
            Map.of("requestsPerSecond", 5, "virtualUsers", 2, "durationSeconds", 60, "datasetSize", 10),
            List.of());

    @Override
    public WorkloadContract contract() {
        return CONTRACT;
    }
}
