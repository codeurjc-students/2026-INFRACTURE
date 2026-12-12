package es.codeurjc.infracture.catalog.application;

import es.codeurjc.infracture.catalog.domain.Capability;
import es.codeurjc.infracture.catalog.domain.ParameterContract;
import es.codeurjc.infracture.catalog.domain.WorkloadContract;
import es.codeurjc.infracture.catalog.domain.WorkloadContract.ParameterSumContract;
import es.codeurjc.infracture.catalog.domain.WorkloadProfileDefinition;
import java.util.List;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;

// Weighted read/create/update traffic with bounded per-VU reuse of created item identifiers.
@Component
@Order(30)
public class WeightedCrudDefinition implements WorkloadProfileDefinition {

    private static final WorkloadContract CONTRACT = new WorkloadContract("WEIGHTED_CRUD", 2, List.of(
            new ParameterContract("requestsPerSecond", "Requests per second", "req/s",
                    "Target arrival rate of HTTP requests sent to the target node.", 1, 50, 5),
            new ParameterContract("virtualUsers", "Virtual users", "VUs",
                    "Maximum requests kept in flight at the same time.", 1, 20, 2),
            new ParameterContract("durationSeconds", "Duration", "s",
                    "Total time the load generator sends traffic.", 10, 600, 60),
            new ParameterContract("datasetSize", "Dataset size", "items",
                    "Number of seeded items (1..N) targeted by reads and updates.", 1,
                    PostgresqlDefinition.INITIAL_ITEMS, 10),
            new ParameterContract("readWeight", "Read weight", "%",
                    "Share of GET /items/{id} requests (weights must sum to 100).", 0, 100, 60),
            new ParameterContract("createWeight", "Create weight", "%",
                    "Share of POST /items requests (weights must sum to 100).", 0, 100, 20),
            new ParameterContract("updateWeight", "Update weight", "%",
                    "Share of PUT /items/{id} requests (weights must sum to 100).", 0, 100, 20)),
            List.of(Capability.HTTP, Capability.RESOURCE_READ, Capability.RESOURCE_WRITE),
            List.of(new ParameterSumContract(List.of("readWeight", "createWeight", "updateWeight"), 100,
                    "WEIGHTS_MUST_SUM_100")));

    @Override
    public WorkloadContract contract() {
        return CONTRACT;
    }
}
