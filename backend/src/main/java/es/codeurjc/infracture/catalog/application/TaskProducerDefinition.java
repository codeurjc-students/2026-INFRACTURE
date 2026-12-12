package es.codeurjc.infracture.catalog.application;

import es.codeurjc.infracture.catalog.domain.Capability;
import es.codeurjc.infracture.catalog.domain.ParameterContract;
import es.codeurjc.infracture.catalog.domain.WorkloadContract;
import es.codeurjc.infracture.catalog.domain.WorkloadProfileDefinition;
import java.util.List;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;

// Continuous HTTP task creation (POST /tasks) aimed at components offering TASK_CREATE.
@Component
@Order(40)
public class TaskProducerDefinition implements WorkloadProfileDefinition {

    private static final WorkloadContract CONTRACT = new WorkloadContract("TASK_PRODUCER", 1, List.of(
            new ParameterContract("requestsPerSecond", "Requests per second", "req/s",
                    "Target arrival rate of HTTP requests sent to the target node.", 1, 50, 5),
            new ParameterContract("virtualUsers", "Virtual users", "VUs",
                    "Maximum requests kept in flight at the same time.", 1, 20, 2),
            new ParameterContract("durationSeconds", "Duration", "s",
                    "Total time the load generator sends traffic.", 10, 600, 60)),
            List.of(Capability.HTTP, Capability.TASK_CREATE), List.of());

    @Override
    public WorkloadContract contract() {
        return CONTRACT;
    }
}
