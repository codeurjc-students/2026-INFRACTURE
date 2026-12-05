package es.codeurjc.infracture.catalog.application;

import es.codeurjc.infracture.catalog.domain.Capability;
import es.codeurjc.infracture.catalog.domain.ParameterContract;
import es.codeurjc.infracture.catalog.domain.WorkloadContract;
import es.codeurjc.infracture.catalog.domain.WorkloadProfileDefinition;
import java.util.List;
import java.util.Map;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;

// Continuous HTTP task creation (POST /tasks) aimed at components offering TASK_CREATE.
@Component
@Order(40)
public class TaskProducerDefinition implements WorkloadProfileDefinition {

    private static final WorkloadContract CONTRACT = new WorkloadContract("TASK_PRODUCER", 1, List.of(
            new ParameterContract("requestsPerSecond", 1, 50),
            new ParameterContract("virtualUsers", 1, 20),
            new ParameterContract("durationSeconds", 10, 600)),
            List.of(Capability.HTTP, Capability.TASK_CREATE),
            Map.of("requestsPerSecond", 5, "virtualUsers", 2, "durationSeconds", 60), List.of());

    @Override
    public WorkloadContract contract() {
        return CONTRACT;
    }
}
