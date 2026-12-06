package es.codeurjc.infracture.catalog.application;

import es.codeurjc.infracture.catalog.domain.Capability;
import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.catalog.domain.ComponentTypeDefinition;
import es.codeurjc.infracture.catalog.domain.ParameterContract;
import es.codeurjc.infracture.catalog.domain.PortContract;
import es.codeurjc.infracture.catalog.domain.ProfileContract;
import es.codeurjc.infracture.catalog.domain.TemplateContract;
import java.util.List;
import org.springframework.stereotype.Component;

@Component
public class WorkerDefinition implements ComponentTypeDefinition {

    private static final List<ParameterContract> CONSUMER_PARAMETERS = List.of(
            new ParameterContract("processingMs", 0, 5000),
            new ParameterContract("failurePercent", 0, 100),
            new ParameterContract("maxAttempts", 1, 5));

    private static final TemplateContract CONTRACT = new TemplateContract(ComponentType.WORKER, 2, List.of(
            new ProfileContract("CONSUMER", CONSUMER_PARAMETERS, List.of(
                    new PortContract("queue", "Consumes from", List.of(Capability.MESSAGE_BROKER), 1, 1, true),
                    new PortContract("result", "Writes results to",
                            List.of(Capability.SQL_DATABASE, Capability.KEY_VALUE), 0, 1)),
                    List.of())));

    @Override
    public ComponentType type() {
        return ComponentType.WORKER;
    }

    @Override
    public TemplateContract contract() {
        return CONTRACT;
    }
}
