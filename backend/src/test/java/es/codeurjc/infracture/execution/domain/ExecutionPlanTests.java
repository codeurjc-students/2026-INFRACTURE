package es.codeurjc.infracture.execution.domain;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalArgumentException;

import es.codeurjc.infracture.execution.domain.ExecutionPlan.CommandProbe;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Container;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Counters;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.HttpProbe;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Limits;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.MetricKind;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.MetricSeries;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Node;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Proxy;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Route;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.RunAs;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Storage;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.StorageKind;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Wiring;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class ExecutionPlanTests {

    private static final UUID ORDERS = UUID.fromString("3f0c8a1e-5b7d-4c2a-9f1e-2d6b8a4c7e10");
    private static final Limits LIMITS = new Limits(0.5, 384L << 20, 200);
    private final JsonMapper json = JsonMapper.builder().build();

    @Test
    void readsEachProbeByItsType() throws IOException {
        ExecutionPlan plan;
        try (InputStream input = getClass().getClassLoader().getResourceAsStream("execution/database-crud-plan.json")) {
            plan = json.readValue(input, ExecutionPlan.class);
        }

        assertThat(plan.nodes().getFirst().health()).isEqualTo(new HttpProbe(8080, "/health", 2, 2, 15, 60));
        assertThat(plan.nodes().getLast().health()).isInstanceOf(CommandProbe.class);
    }

    @Test
    void keepsACommandProbeTypedStorageAndTypedMetricSeriesThroughStorage() {
        Node node = new Node(ORDERS, "c-1", new Container("postgres", null, new RunAs(70, 70),
                List.of(Storage.persistent("/var/lib/postgresql"), Storage.ephemeral("/var/run/postgresql"))),
                new Wiring(Map.of(), Map.of("POSTGRES_PASSWORD", ORDERS), List.of()),
                new CommandProbe(List.of("pg_isready"), 2, 2, 15, 60), null,
                new Counters(URI.create("http://c-1:15692/metrics"), Map.of(
                        "requests", MetricSeries.counter("infracture_requests_total"),
                        "messages_ready", MetricSeries.gauge("rabbitmq_queue_messages_ready", "messages"))),
                LIMITS);
        ExecutionPlan plan = new ExecutionPlan("p", Map.of(), List.of(node), null);

        String serialized = json.writeValueAsString(plan);
        assertThat(serialized).contains("\"kind\":\"PERSISTENT\"", "\"kind\":\"EPHEMERAL\"");
        assertThat(serialized).contains("\"kind\":\"GAUGE\"");
        assertThat(serialized).contains("\"unit\":\"messages\"");
        ExecutionPlan roundTripped = json.readValue(serialized, ExecutionPlan.class);
        assertThat(roundTripped).isEqualTo(plan);
        assertThat(roundTripped.node(ORDERS).container().storage())
                .containsExactly(new Storage("/var/lib/postgresql", StorageKind.PERSISTENT),
                        new Storage("/var/run/postgresql", StorageKind.EPHEMERAL));
        assertThat(roundTripped.node(ORDERS).counters().series().get("messages_ready").kind())
                .isEqualTo(MetricKind.GAUGE);
    }

    @Test
    void keepsLabeledAndSubjectScopedMetricSeriesThroughStorageAndReadsLegacySeries() {
        UUID backend = UUID.fromString("5a1d2c3b-4e5f-4a6b-8c7d-9e0f1a2b3c4d");
        MetricSeries labeled = MetricSeries.gauge("haproxy_server_status", "state",
                Map.of("proxy", "servers", "server", "c-" + backend, "state", "UP"), backend);
        MetricSeries plain = MetricSeries.counter("infracture_requests_total");
        Node node = new Node(ORDERS, "c-lb", new Container("infracture/load-balancer:0.1.0", null, null, List.of()),
                new Wiring(Map.of(), Map.of(), List.of(backend)), new HttpProbe(8404, "/health", 2, 2, 15, 30), null,
                new Counters(URI.create("http://c-lb:8404/metrics?scope=backend&scope=server"),
                        Map.of("plain", plain, "backend:" + backend + ":up", labeled)),
                LIMITS);
        ExecutionPlan plan = new ExecutionPlan("p", Map.of(), List.of(node), null);

        String serialized = json.writeValueAsString(plan);
        assertThat(serialized).contains("\"subject\":\"" + backend + "\"");
        assertThat(serialized).contains("\"state\":\"UP\"");
        // Plain series omit empty labels and null subject so existing JSONB plans stay concise.
        assertThat(serialized).contains("\"plain\":{\"metric\":\"infracture_requests_total\",\"kind\":\"COUNTER\"}");
        assertThat(json.readValue(serialized, ExecutionPlan.class)).isEqualTo(plan);

        MetricSeries legacy = json.readValue("{\"metric\":\"infracture_requests_total\",\"kind\":\"COUNTER\"}",
                MetricSeries.class);
        assertThat(legacy).isEqualTo(plain);
        assertThat(legacy.labels()).isEmpty();
        assertThat(legacy.subject()).isNull();
    }

    // Docker would create the directory as root, and the service could not write to it.
    @Test
    void refusesStorageWithoutAUserToOwnItOrWithARelativePath() {
        assertThatIllegalArgumentException()
                .isThrownBy(() -> new Container("postgres", null, null,
                        List.of(Storage.persistent("/var/lib/postgresql"))));
        assertThatIllegalArgumentException()
                .isThrownBy(() -> Storage.persistent("var/lib/postgresql"));
        assertThatIllegalArgumentException()
                .isThrownBy(() -> Storage.ephemeral(""));
    }

    @Test
    void keepsProxyRoutesThroughStorageAndOmitsNullProxyForPreProxyCompatibility() {
        Proxy proxy = new Proxy("ghcr.io/shopify/toxiproxy:2.13.0@sha256:abc", "proxy-12", 8474,
                new RunAs(65532, 65532), new Limits(0.5, 128L << 20, 64),
                List.of(new Route("workload:" + ORDERS, "p-" + ORDERS, 20000, "c-" + ORDERS + ":8080")));
        ExecutionPlan withProxy = new ExecutionPlan("p", Map.of(), List.of(), null, proxy);

        String serialized = json.writeValueAsString(withProxy);
        assertThat(serialized).contains("\"proxy\"", "\"host\":\"proxy-12\"", "\"listenPort\":20000");
        assertThat(json.readValue(serialized, ExecutionPlan.class)).isEqualTo(withProxy);

        ExecutionPlan withoutProxy = new ExecutionPlan("p", Map.of(), List.of(), null);
        String legacyJson = json.writeValueAsString(withoutProxy);
        assertThat(legacyJson).doesNotContain("\"proxy\"");
        assertThat(json.readValue(legacyJson, ExecutionPlan.class).proxy()).isNull();

        assertThatIllegalArgumentException().isThrownBy(() -> new Proxy("img", "proxy-1", 8474,
                new RunAs(65532, 65532), LIMITS, List.of()));
        assertThatIllegalArgumentException().isThrownBy(() -> new Route("k", "p-1", 80, "c-1:8080"));
    }
}
