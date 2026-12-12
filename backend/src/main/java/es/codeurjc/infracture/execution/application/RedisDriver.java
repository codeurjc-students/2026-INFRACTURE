package es.codeurjc.infracture.execution.application;

import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.execution.domain.ExecutedComponent;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.CommandProbe;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Container;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Limits;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.RunAs;
import java.net.URI;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

// Runs a temporary Redis for the experiment. Data lives only in memory (no RDB/AOF persistence) and goes with
// the container. Starting via `sh -c "exec redis-server ..."` expands the HMAC password inside the container
// without storing it in the plan, keeps redis-server as PID 1 for clean SIGTERM shutdown, and skips the image
// entrypoint's optional module loading (keeping memory and PID usage well inside experiment limits).
@Component
class RedisDriver implements ComponentDriver {

    private static final int PORT = 6379;
    // In redis:8-alpine, the `redis` user is uid=999, gid=1000.
    private static final RunAs REDIS = new RunAs(999, 1000);
    private static final String DEFAULT_IMAGE =
            "redis:8-alpine@sha256:5af80107c1eeecb484a2269b80a26d12bfa6521787da4663bd9f19f60a163483";
    static final List<String> COMMAND = List.of("sh", "-c",
            "exec redis-server --save '' --appendonly no --maxmemory 64mb --maxmemory-policy volatile-lru "
                    + "--requirepass \"$REDISCLI_AUTH\"");
    static final List<String> HEALTH_COMMAND = List.of("sh", "-c",
            "[ \"$(redis-cli -h 127.0.0.1 -p " + PORT + " ping 2>/dev/null)\" = PONG ]");

    private final String image;

    RedisDriver(@Value("${infracture.execution.redis-image:" + DEFAULT_IMAGE + "}") String image) {
        this.image = image;
    }

    @Override
    public ComponentType type() {
        return ComponentType.REDIS;
    }

    @Override
    public Set<String> profiles() {
        return Set.of("DEFAULT");
    }

    static final Limits LIMITS = new Limits(0.25, 128L << 20, 64);

    @Override
    public Limits limits() {
        return LIMITS;
    }

    @Override
    public Service service(ExecutedComponent component, Map<String, List<Dependency>> dependencies) {
        return new Service(new Container(image, COMMAND, REDIS, List.of()), Map.of(),
                Map.of("REDISCLI_AUTH", component.getKey()), new CommandProbe(HEALTH_COMMAND, 2, 2, 15, 60));
    }

    @Override
    public Address address(String host) {
        return new Address(URI.create("redis://" + host + ":" + PORT), null);
    }
}
