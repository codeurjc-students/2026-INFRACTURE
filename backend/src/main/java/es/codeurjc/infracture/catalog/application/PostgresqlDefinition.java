package es.codeurjc.infracture.catalog.application;

import es.codeurjc.infracture.catalog.domain.Capability;
import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.catalog.domain.ComponentTypeDefinition;
import es.codeurjc.infracture.catalog.domain.ParameterContract;
import es.codeurjc.infracture.catalog.domain.ProfileContract;
import es.codeurjc.infracture.catalog.domain.TemplateContract;
import java.util.List;
import org.springframework.stereotype.Component;

@Component
public class PostgresqlDefinition implements ComponentTypeDefinition {

    // Items seeded in every PostgreSQL, and so the datasetSize limit.
    public static final int INITIAL_ITEMS = 1000;

    private static final List<ParameterContract> PARAMETERS = List.of(
            new ParameterContract("queryDelayMs", "Query delay", "ms",
                    "Simulated database query delay applied by connected clients.", 0, 1000, 0));

    private static final TemplateContract CONTRACT = new TemplateContract(ComponentType.POSTGRESQL, 2, List.of(
            new ProfileContract("DEFAULT", PARAMETERS, List.of(), List.of(Capability.SQL_DATABASE))));

    @Override
    public ComponentType type() {
        return ComponentType.POSTGRESQL;
    }

    @Override
    public TemplateContract contract() {
        return CONTRACT;
    }
}
