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
public class LoadBalancerDefinition implements ComponentTypeDefinition {

    public static final String BACKENDS_PORT = "backends";
    public static final int MAX_BACKENDS = 10;

    private static final List<ParameterContract> PARAMETERS = List.of(
            new ParameterContract("healthCheckIntervalMs", "Health check interval", "ms",
                    "Milliseconds between active health probes to each backend.", 500, 30000, 2000),
            new ParameterContract("unhealthyThreshold", "Unhealthy threshold", null,
                    "Consecutive failed checks before removing a backend from rotation.", 1, 10, 2),
            new ParameterContract("healthyThreshold", "Healthy threshold", null,
                    "Consecutive successful checks before returning a backend to rotation.", 1, 10, 2));
    private static final List<PortContract> PORTS = List.of(
            new PortContract(BACKENDS_PORT, "Backends", List.of(Capability.HTTP), 1, MAX_BACKENDS, false, true));
    private static final List<Capability> CAPABILITIES = List.of(Capability.HTTP);

    private static final TemplateContract CONTRACT = new TemplateContract(ComponentType.LOAD_BALANCER, 1, List.of(
            new ProfileContract("ROUND_ROBIN", PARAMETERS, PORTS, CAPABILITIES),
            new ProfileContract("LEAST_CONNECTIONS", PARAMETERS, PORTS, CAPABILITIES)));

    @Override
    public ComponentType type() {
        return ComponentType.LOAD_BALANCER;
    }

    @Override
    public TemplateContract contract() {
        return CONTRACT;
    }
}
