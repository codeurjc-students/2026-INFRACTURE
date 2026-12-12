package es.codeurjc.infracture.execution.application;

import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.execution.domain.ExecutedComponent;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Container;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Counters;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Limits;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Probe;
import java.net.URI;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

// What one ComponentType adds to the plan. PlanCompiler adds what every service shares.
public interface ComponentDriver {

    // Measured peaks: 276 MiB and 87 PIDs.
    Limits DEFAULT_LIMITS = new Limits(0.5, 384L << 20, 200);

    ComponentType type();

    // The profiles of the type this driver can run. Run refuses a node whose profile is not here.
    Set<String> profiles();

    // The outgoing ports this driver wires. Fail-closed so a port added to a contract cannot be silently ignored.
    default Set<String> ports() {
        return Set.of();
    }

    default Limits limits() {
        return DEFAULT_LIMITS;
    }

    // dependencies is keyed by port name, with each port's targets sorted deterministically by key.
    Service service(ExecutedComponent component, Map<String, List<Dependency>> dependencies);

    default URI evidence(String host) {
        return null;
    }

    default Counters counters(String host, ExecutedComponent component, Map<String, List<Dependency>> dependencies) {
        return null;
    }

    // Fail-closed helper for single-cardinality ports (0..1 or 1..1).
    static Dependency single(Map<String, List<Dependency>> dependencies, String port) {
        List<Dependency> targets = dependencies.getOrDefault(port, List.of());
        if (targets.size() > 1) {
            throw new IllegalStateException("Port %s accepts at most one dependency".formatted(port));
        }
        return targets.isEmpty() ? null : targets.getFirst();
    }

    // Where a load sends its HTTP requests, or null when the type does not accept HTTP.
    default URI httpUrl(String host) {
        return null;
    }

    default Address address(String host) {
        return null;
    }

    record Service(Container container, Map<String, String> environment, Map<String, UUID> secrets, Probe health) {
    }

    record Address(URI url, String user) {
    }

    record Dependency(UUID key, String name, Address address, Map<String, Integer> parameters) {

        public Dependency {
            parameters = parameters == null ? Map.of() : Map.copyOf(parameters);
        }

        public Dependency(UUID key, String name, Address address) {
            this(key, name, address, Map.of());
        }
    }
}
