package es.codeurjc.infracture.catalog.application;

import es.codeurjc.infracture.catalog.domain.Capability;
import es.codeurjc.infracture.catalog.domain.ParameterContract;
import es.codeurjc.infracture.catalog.domain.WorkloadContract;
import es.codeurjc.infracture.catalog.domain.WorkloadProfileDefinition;
import java.util.List;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;

@Component
@Order(10)
public class ConstantHttpDefinition implements WorkloadProfileDefinition {

    private static final WorkloadContract CONTRACT = new WorkloadContract("CONSTANT_HTTP", 1, List.of(
            new ParameterContract("requestsPerSecond", "Requests per second", "req/s",
                    "Target arrival rate of HTTP requests sent to the target node.", 1, 50, 5),
            new ParameterContract("virtualUsers", "Virtual users", "VUs",
                    "Maximum requests kept in flight at the same time.", 1, 20, 2),
            new ParameterContract("durationSeconds", "Duration", "s",
                    "Total time the load generator sends traffic.", 10, 600, 60)),
            List.of(Capability.HTTP), List.of());

    @Override
    public WorkloadContract contract() {
        return CONTRACT;
    }
}
