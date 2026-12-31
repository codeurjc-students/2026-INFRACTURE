package es.codeurjc.infracture.execution.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalStateException;

import es.codeurjc.infracture.catalog.domain.ComponentConfiguration;
import es.codeurjc.infracture.catalog.domain.ComponentTemplate;
import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.execution.application.ComponentDriver.Address;
import es.codeurjc.infracture.execution.application.ComponentDriver.Dependency;
import es.codeurjc.infracture.execution.domain.ExecutedComponent;
import es.codeurjc.infracture.execution.domain.Execution;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Counters;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.HttpProbe;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.MetricKind;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.MetricSeries;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.project.domain.ComponentDraft;
import es.codeurjc.infracture.project.domain.Connection;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.Scenario;
import java.net.URI;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class LoadBalancerDriverTests {

    private static final UUID LB = UUID.fromString("11111111-1111-4111-8111-111111111111");
    private static final UUID BACKEND_A = UUID.fromString("22222222-2222-4222-8222-222222222222");
    private static final UUID BACKEND_B = UUID.fromString("33333333-3333-4333-8333-333333333333");

    private final LoadBalancerDriver driver = new LoadBalancerDriver("infracture/load-balancer:0.1.0");

    @Test
    void declaresTypeProfilesPortsHttpEndpointsAndHealthProbe() {
        assertThat(driver.type()).isEqualTo(ComponentType.LOAD_BALANCER);
        assertThat(driver.profiles()).containsExactlyInAnyOrder("ROUND_ROBIN", "LEAST_CONNECTIONS");
        assertThat(driver.ports()).containsExactly("backends");
        assertThat(driver.httpUrl("c-lb")).isEqualTo(URI.create("http://c-lb:8080/"));
        assertThat(driver.evidence("c-lb")).isEqualTo(URI.create("http://c-lb:8080/"));
        assertThat(driver.address("c-lb")).isEqualTo(new Address(URI.create("http://c-lb:8080/"), null));
    }

    @Test
    void rendersDeterministicHaProxyConfigForRoundRobinAndLeastConnectionsWithoutUserText() {
        List<Dependency> backends = List.of(
                new Dependency(BACKEND_A, "orders-api-1 $(whoami)",
                        new Address(URI.create("http://p-" + BACKEND_A + ":20000/"), null)),
                new Dependency(BACKEND_B, "orders-api-2; drop",
                        new Address(URI.create("http://p-" + BACKEND_B + ":20001/"), null)));

        ExecutedComponent roundRobin = loadBalancer("ROUND_ROBIN", 1500, 3, 2);
        ComponentDriver.Service service = driver.service(roundRobin, Map.of("backends", backends));
        String config = service.environment().get("HAPROXY_CONFIG");

        assertThat(service.container().image()).isEqualTo("infracture/load-balancer:0.1.0");
        assertThat(service.container().command()).isNull();
        assertThat(service.container().storage()).isEmpty();
        assertThat(service.secrets()).isEmpty();
        assertThat(service.health()).isEqualTo(new HttpProbe(8404, "/health", 2, 2, 15, 30));
        assertThat(config)
                .contains("nbthread 1")
                .contains("maxconn 2000")
                .contains("hard-stop-after 5s")
                .contains("option http-buffer-request")
                .contains("option redispatch 1")
                .contains("retries 2")
                .contains("retry-on conn-failure empty-response")
                .contains("timeout check 2s")
                .contains("resolvers docker")
                .contains("parse-resolv-conf")
                .contains("http-request use-service prometheus-exporter if { path /metrics }")
                .contains("http-request return status 200 content-type text/plain string \"ok\" if { path /health }")
                .contains("balance roundrobin")
                .contains("http-check send meth GET uri /health")
                .contains("http-check expect status 200")
                .contains(
                        "default-server resolvers docker resolve-prefer ipv4 init-addr libc,none check inter 1500ms fall 3 rise 2")
                .contains("server c-" + BACKEND_A + " p-" + BACKEND_A + ":20000")
                .contains("server c-" + BACKEND_B + " p-" + BACKEND_B + ":20001")
                .doesNotContain("whoami")
                .doesNotContain("drop")
                .doesNotContain("$");

        String leastConn = driver.service(loadBalancer("LEAST_CONNECTIONS", 500, 1, 4), Map.of("backends", backends))
                .environment().get("HAPROXY_CONFIG");
        assertThat(leastConn)
                .contains("balance leastconn")
                .contains("check inter 500ms fall 1 rise 4");
    }

    @Test
    void declaresAggregateAndPerBackendPrometheusMetricsWithSubjectUuids() {
        List<Dependency> backends = List.of(
                new Dependency(BACKEND_A, "api-a", new Address(URI.create("http://p-" + BACKEND_A + ":20000/"), null)),
                new Dependency(BACKEND_B, "api-b", new Address(URI.create("http://p-" + BACKEND_B + ":20001/"), null)));
        ExecutedComponent lb = loadBalancer("ROUND_ROBIN", 2000, 2, 2);

        Counters counters = driver.counters("c-lb", lb, Map.of("backends", backends));

        assertThat(counters.endpoint())
                .isEqualTo(URI.create("http://c-lb:8404/metrics?scope=backend&scope=server"));
        assertThat(counters.series()).containsExactly(
                Map.entry("requests", MetricSeries.counter("haproxy_backend_http_requests_total", null,
                        Map.of("proxy", "servers"), null)),
                Map.entry("errors", MetricSeries.counter("haproxy_backend_http_responses_total", null,
                        Map.of("proxy", "servers", "code", "5xx"), null)),
                Map.entry("active_backends", MetricSeries.gauge("haproxy_backend_active_servers", null,
                        Map.of("proxy", "servers"), null)),
                Map.entry("backend:" + BACKEND_A + ":requests", MetricSeries.counter(
                        "haproxy_server_http_requests_total", null,
                        Map.of("proxy", "servers", "server", "c-" + BACKEND_A), BACKEND_A)),
                Map.entry("backend:" + BACKEND_A + ":up", MetricSeries.gauge(
                        "haproxy_server_status", "state",
                        Map.of("proxy", "servers", "server", "c-" + BACKEND_A, "state", "UP"), BACKEND_A)),
                Map.entry("backend:" + BACKEND_B + ":requests", MetricSeries.counter(
                        "haproxy_server_http_requests_total", null,
                        Map.of("proxy", "servers", "server", "c-" + BACKEND_B), BACKEND_B)),
                Map.entry("backend:" + BACKEND_B + ":up", MetricSeries.gauge(
                        "haproxy_server_status", "state",
                        Map.of("proxy", "servers", "server", "c-" + BACKEND_B, "state", "UP"), BACKEND_B)));
        assertThat(counters.series().get("active_backends").kind()).isEqualTo(MetricKind.GAUGE);
    }

    @Test
    void failsClosedOnMissingBackendsUnsupportedProfileInvalidParametersUnsafeHostOrMultiSinglePort() {
        List<Dependency> oneBackend = List.of(new Dependency(BACKEND_A, "api-a",
                new Address(URI.create("http://c-" + BACKEND_A + ":8080/"), null)));

        assertThatIllegalStateException()
                .isThrownBy(() -> LoadBalancerDriver.renderConfig("ROUND_ROBIN", 2000, 2, 2, List.of()))
                .withMessageContaining("at least one backend");
        assertThatIllegalStateException()
                .isThrownBy(() -> LoadBalancerDriver.renderConfig("IP_HASH", 2000, 2, 2, oneBackend))
                .withMessageContaining("Unsupported Load Balancer profile");
        assertThatIllegalStateException()
                .isThrownBy(() -> LoadBalancerDriver.renderConfig("ROUND_ROBIN", 0, 2, 2, oneBackend))
                .withMessageContaining("must be positive");
        assertThatIllegalStateException()
                .isThrownBy(() -> LoadBalancerDriver.renderConfig("ROUND_ROBIN", 2000, 2, 2,
                        List.of(new Dependency(BACKEND_A, "bad",
                                new Address(URI.create("http://BAD_HOST:8080/"), null)))))
                .withMessageContaining("Invalid backend host");
        assertThatIllegalStateException()
                .isThrownBy(() -> ComponentDriver.single(Map.of("database", List.of(
                        oneBackend.getFirst(),
                        new Dependency(BACKEND_B, "db2", new Address(URI.create("http://c-2:8080/"), null)))),
                        "database"))
                .withMessageContaining("at most one dependency");
    }

    private static ExecutedComponent loadBalancer(String profile, int intervalMs, int fall, int rise) {
        User owner = new User("alice", "hash", "alice@example.com", "Alice", UserRole.USER);
        Scenario scenario = new Scenario(new Project(owner, "LB", null), "Balanced", null);
        Map<String, ComponentTemplate> templates = Map.of(
                "load-balancer", new ComponentTemplate("load-balancer", "Load Balancer", ComponentType.LOAD_BALANCER,
                        true, new ComponentConfiguration("ROUND_ROBIN", Map.of(
                                "healthCheckIntervalMs", 2000, "unhealthyThreshold", 2, "healthyThreshold", 2))),
                "http-service", new ComponentTemplate("http-service", "HTTP Service", ComponentType.HTTP_SERVICE,
                        true, new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0))));
        scenario.replaceGraph(1, List.of(
                new ComponentDraft(LB, "load-balancer", "edge-lb", 0, 0,
                        new ComponentConfiguration(profile, Map.of("healthCheckIntervalMs", intervalMs,
                                "unhealthyThreshold", fall, "healthyThreshold", rise))),
                new ComponentDraft(BACKEND_A, "http-service", "api-1", 0, 0,
                        new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0)))),
                List.of(new Connection(LB, "backends", BACKEND_A)), null, templates);
        Execution execution = new Execution(scenario,
                Map.of(ComponentType.LOAD_BALANCER, 1, ComponentType.HTTP_SERVICE, 1), null);
        return execution.getComponents().stream()
                .filter(component -> component.getType() == ComponentType.LOAD_BALANCER)
                .findFirst().orElseThrow();
    }
}
