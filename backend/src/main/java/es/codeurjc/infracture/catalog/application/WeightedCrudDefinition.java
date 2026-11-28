package es.codeurjc.infracture.catalog.application;

import es.codeurjc.infracture.catalog.domain.Capability;
import es.codeurjc.infracture.catalog.domain.ParameterContract;
import es.codeurjc.infracture.catalog.domain.WorkloadContract;
import es.codeurjc.infracture.catalog.domain.WorkloadContract.ParameterSumContract;
import es.codeurjc.infracture.catalog.domain.WorkloadProfileDefinition;
import java.util.List;
import java.util.Map;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;

// Weighted read/create/update traffic with bounded per-VU reuse of created item identifiers.
// datasetSize is bounded by the 100 initial items seeded by demo-app (ItemStore.INITIAL_ITEMS).
@Component
@Order(30)
public class WeightedCrudDefinition implements WorkloadProfileDefinition {

    private static final WorkloadContract CONTRACT = new WorkloadContract("WEIGHTED_CRUD", 1, List.of(
            new ParameterContract("requestsPerSecond", 1, 50),
            new ParameterContract("virtualUsers", 1, 20),
            new ParameterContract("durationSeconds", 10, 600),
            new ParameterContract("datasetSize", 1, 100),
            new ParameterContract("readWeight", 0, 100),
            new ParameterContract("createWeight", 0, 100),
            new ParameterContract("updateWeight", 0, 100)),
            List.of(Capability.HTTP, Capability.RESOURCE_READ, Capability.RESOURCE_WRITE),
            Map.of("requestsPerSecond", 5, "virtualUsers", 2, "durationSeconds", 60, "datasetSize", 10,
                    "readWeight", 60, "createWeight", 20, "updateWeight", 20),
            List.of(new ParameterSumContract(List.of("readWeight", "createWeight", "updateWeight"), 100,
                    "WEIGHTS_MUST_SUM_100")));

    @Override
    public WorkloadContract contract() {
        return CONTRACT;
    }
}
