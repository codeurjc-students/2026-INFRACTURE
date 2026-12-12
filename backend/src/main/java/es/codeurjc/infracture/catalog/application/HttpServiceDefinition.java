package es.codeurjc.infracture.catalog.application;

import es.codeurjc.infracture.catalog.domain.Capability;
import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.catalog.domain.ComponentTypeDefinition;
import es.codeurjc.infracture.catalog.domain.ParameterContract;
import es.codeurjc.infracture.catalog.domain.PortContract;
import es.codeurjc.infracture.catalog.domain.ProfileContract;
import es.codeurjc.infracture.catalog.domain.TemplateContract;
import java.util.List;
import java.util.stream.Stream;
import org.springframework.stereotype.Component;

@Component
public class HttpServiceDefinition implements ComponentTypeDefinition {

    private static final List<ParameterContract> COMMON_PARAMETERS = List.of(
            new ParameterContract("responseDelayMs", "Response delay", "ms",
                    "Fixed wait added to every request before responding.", 0, 5000, 0),
            new ParameterContract("responseJitterMs", "Response jitter", "ms",
                    "Random extra delay up to this value added to each request.", 0, 5000, 0),
            // k6 sends at most 20 requests at once, so a higher limit would never be reached.
            new ParameterContract("maxConcurrentRequests", "Max concurrent requests", null,
                    "In-flight requests allowed before rejecting excess traffic with 503.", 1, 20, 20),
            new ParameterContract("errorRatePercent", "Error rate", "%",
                    "Percentage of admitted requests that fail with HTTP 500.", 0, 100, 0));

    private static final List<ParameterContract> CACHE_ASIDE_PARAMETERS = Stream.concat(
            COMMON_PARAMETERS.stream(),
            Stream.of(
                    // A load lasts at most 600 s, so a longer TTL would never expire.
                    new ParameterContract("cacheTtlSeconds", "Cache TTL", "s",
                            "Seconds a cached item stays in Redis before expiring.", 1, 600, 60)))
            .toList();

    private static final List<ParameterContract> DOWNSTREAM_PARAMETERS = Stream.concat(
            COMMON_PARAMETERS.stream(),
            Stream.of(
                    // Below k6's 10 s timeout, though delay and jitter add to it.
                    new ParameterContract("downstreamTimeoutMs", "Downstream timeout", "ms",
                            "Maximum wait for the downstream service before returning 504.", 100, 9000, 3000)))
            .toList();

    private static final PortContract DATABASE = new PortContract("database", "Database",
            List.of(Capability.SQL_DATABASE), 1, 1);
    private static final List<Capability> RESOURCES = List.of(Capability.HTTP, Capability.RESOURCE_READ,
            Capability.RESOURCE_WRITE);

    private static final TemplateContract CONTRACT = new TemplateContract(ComponentType.HTTP_SERVICE, 2, List.of(
            new ProfileContract("STATELESS", COMMON_PARAMETERS, List.of(), List.of(Capability.HTTP)),
            new ProfileContract("DATABASE_CRUD", COMMON_PARAMETERS, List.of(DATABASE), RESOURCES),
            new ProfileContract("CACHE_ASIDE", CACHE_ASIDE_PARAMETERS, List.of(
                    new PortContract("cache", "Cache", List.of(Capability.KEY_VALUE), 1, 1), DATABASE), RESOURCES),
            new ProfileContract("QUEUE_PRODUCER", COMMON_PARAMETERS, List.of(
                    new PortContract("queue", "Publishes to", List.of(Capability.MESSAGE_BROKER), 1, 1)),
                    List.of(Capability.HTTP, Capability.TASK_CREATE)),
            new ProfileContract("DOWNSTREAM_HTTP", DOWNSTREAM_PARAMETERS, List.of(
                    new PortContract("downstream", "Calls", List.of(Capability.HTTP), 1, 1, false, true)),
                    List.of(Capability.HTTP))));

    @Override
    public ComponentType type() {
        return ComponentType.HTTP_SERVICE;
    }

    @Override
    public TemplateContract contract() {
        return CONTRACT;
    }
}
