package es.codeurjc.infracture.catalog.application;

import es.codeurjc.infracture.catalog.domain.Capability;
import es.codeurjc.infracture.catalog.domain.ParameterContract;
import es.codeurjc.infracture.catalog.domain.WorkloadContract;
import es.codeurjc.infracture.catalog.domain.WorkloadProfileDefinition;
import java.util.List;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;

// Repeated reads of a small item set (1..datasetSize) to exercise stateful reads and caches.
@Component
@Order(20)
public class RepeatedReadDefinition implements WorkloadProfileDefinition {

    private static final WorkloadContract CONTRACT = new WorkloadContract("REPEATED_READ", 2, List.of(
            new ParameterContract("requestsPerSecond", "Requests per second", "req/s",
                    "Target arrival rate of HTTP requests sent to the target node.", 1, 50, 5),
            new ParameterContract("virtualUsers", "Virtual users", "VUs",
                    "Maximum requests kept in flight at the same time.", 1, 20, 2),
            new ParameterContract("durationSeconds", "Duration", "s",
                    "Total time the load generator sends traffic.", 10, 600, 60),
            new ParameterContract("datasetSize", "Dataset size", "items",
                    "Number of seeded items (1..N) targeted by repeated reads.", 1,
                    PostgresqlDefinition.INITIAL_ITEMS, 10)),
            List.of(Capability.HTTP, Capability.RESOURCE_READ), List.of());

    @Override
    public WorkloadContract contract() {
        return CONTRACT;
    }
}
