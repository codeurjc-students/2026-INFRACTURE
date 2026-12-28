package es.codeurjc.infracture.execution.application;

import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.execution.domain.ExecutedComponent;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.CommandProbe;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Container;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Counters;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.MetricSeries;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.RunAs;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Storage;
import java.net.URI;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

// Runs a temporary RabbitMQ for the experiment. Broker data survives container restarts in an
// execution-scoped volume and is deleted on Stop.
// Memory watermark is pinned explicitly via Erlang args because RabbitMQ 4 rejects the deprecated
// RABBITMQ_VM_MEMORY_HIGH_WATERMARK variable and container cgroup detection differs across hosts.
@Component
class RabbitmqDriver implements ComponentDriver {

    private static final int AMQP_PORT = 5672;
    private static final int METRICS_PORT = 15692;
    private static final String USER = "app";
    private static final String MESSAGES_UNIT = "messages";
    // In rabbitmq:4-management-alpine, the `rabbitmq` user is uid=100, gid=101.
    private static final RunAs RABBITMQ = new RunAs(100, 101);
    private static final String DEFAULT_IMAGE =
            "rabbitmq:4-management-alpine@sha256:675e71f68c51d4b6c6f43272a0eb102202af3d80d0e8feb0589cdbe1a13178b9";
    // 288 MiB is 75% of the 384 MiB container limit: leaves headroom above idle (~138 MiB) without risking OOM.
    static final String MEMORY_WATERMARK_ERL_ARGS = "-rabbit vm_memory_high_watermark {absolute,\"288MiB\"}";
    static final List<String> HEALTH_COMMAND = List.of("rabbitmq-diagnostics", "-q", "check_port_connectivity");

    private final String image;

    RabbitmqDriver(@Value("${infracture.execution.rabbitmq-image:" + DEFAULT_IMAGE + "}") String image) {
        this.image = image;
    }

    @Override
    public ComponentType type() {
        return ComponentType.RABBITMQ;
    }

    @Override
    public Set<String> profiles() {
        return Set.of("DEFAULT");
    }

    @Override
    public Service service(ExecutedComponent component, Map<String, List<Dependency>> dependencies) {
        Map<String, String> environment = new LinkedHashMap<>();
        environment.put("RABBITMQ_DEFAULT_USER", USER);
        environment.put("RABBITMQ_SERVER_ADDITIONAL_ERL_ARGS", MEMORY_WATERMARK_ERL_ARGS);
        return new Service(new Container(image, null, RABBITMQ, List.of(Storage.persistent("/var/lib/rabbitmq"))),
                environment, Map.of("RABBITMQ_DEFAULT_PASS", component.getKey()),
                // 5s timeout accommodates Erlang CLI startup under the 0.5 CPU container limit.
                new CommandProbe(HEALTH_COMMAND, 3, 5, 15, 60));
    }

    @Override
    public Counters counters(String host, ExecutedComponent component, Map<String, List<Dependency>> dependencies) {
        Map<String, MetricSeries> series = new LinkedHashMap<>();
        series.put("messages_ready", MetricSeries.gauge("rabbitmq_queue_messages_ready", MESSAGES_UNIT));
        series.put("messages_unacked", MetricSeries.gauge("rabbitmq_queue_messages_unacked", MESSAGES_UNIT));
        series.put("messages_published",
                MetricSeries.counter("rabbitmq_global_messages_routed_total", MESSAGES_UNIT));
        series.put("messages_delivered",
                MetricSeries.counter("rabbitmq_global_messages_delivered_total", MESSAGES_UNIT));
        return new Counters(URI.create("http://" + host + ":" + METRICS_PORT + "/metrics"), series);
    }

    @Override
    public Address address(String host) {
        return new Address(URI.create("amqp://" + host + ":" + AMQP_PORT), USER);
    }
}
