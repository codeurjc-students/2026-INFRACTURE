package es.codeurjc.infracture.execution.application;

import static org.assertj.core.api.Assertions.assertThat;

import es.codeurjc.infracture.execution.application.ComponentDriver.Address;
import es.codeurjc.infracture.execution.application.ComponentDriver.Dependency;
import es.codeurjc.infracture.execution.domain.ExecutionPlan;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Container;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Counters;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.HttpProbe;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Limits;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.MetricSeries;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Node;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Wiring;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.testcontainers.containers.Container.ExecResult;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.Network;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.images.builder.ImageFromDockerfile;
import org.testcontainers.junit.jupiter.Testcontainers;

// Verifies the real infracture/load-balancer image (HAProxy 3.2 + fixed /run.sh entrypoint) under standard
// container confinement: generated config passes `haproxy -c`, starts cleanly, routes traffic around an
// unhealthy backend, and exposes per-backend traffic and UP/DOWN state scraped by CounterScraper.
@Testcontainers
class LoadBalancerDriverIntegrationTests {

    private static final UUID LB = UUID.fromString("11111111-1111-4111-8111-111111111111");
    private static final UUID HEALTHY_BACKEND = UUID.fromString("22222222-2222-4222-8222-222222222222");
    private static final UUID DOWN_BACKEND = UUID.fromString("33333333-3333-4333-8333-333333333333");

    @Test
    void runsGeneratedConfigUnderStandardConfinementAndExposesPerBackendPrometheusMetrics() throws Exception {
        // One healthy server (loopback stats /health on :8404) and one unreachable server (closed port :9999),
        // using distinct hostnames so HAProxy assigns separate server labels.
        List<Dependency> distinctBackends = List.of(
                new Dependency(HEALTHY_BACKEND, "api-up",
                        new Address(URI.create("http://127.0.0.1:8404/"), null)),
                new Dependency(DOWN_BACKEND, "api-down",
                        new Address(URI.create("http://localhost:9999/"), null)));
        String config = LoadBalancerDriver.renderConfig("ROUND_ROBIN", 500, 2, 2, distinctBackends);

        try (GenericContainer<?> container = loadBalancer(config)) {
            container.start();

            ExecResult check = container.execInContainer("haproxy", "-c", "-f", "/tmp/haproxy.cfg");
            assertThat(check.getExitCode()).as(check.getStderr()).isZero();

            Map<String, MetricSeries> series = new LinkedHashMap<>();
            series.put("requests", MetricSeries.counter("haproxy_backend_http_requests_total", null,
                    Map.of("proxy", "servers"), null));
            series.put("active_backends", MetricSeries.gauge("haproxy_backend_active_servers", null,
                    Map.of("proxy", "servers"), null));
            series.put("up_requests", MetricSeries.counter("haproxy_server_http_requests_total", null,
                    Map.of("proxy", "servers", "server", "c-" + HEALTHY_BACKEND), HEALTHY_BACKEND));
            series.put("up_state", MetricSeries.gauge("haproxy_server_status", "state",
                    Map.of("proxy", "servers", "server", "c-" + HEALTHY_BACKEND, "state", "UP"), HEALTHY_BACKEND));
            series.put("down_requests", MetricSeries.counter("haproxy_server_http_requests_total", null,
                    Map.of("proxy", "servers", "server", "c-" + DOWN_BACKEND), DOWN_BACKEND));
            series.put("down_state", MetricSeries.gauge("haproxy_server_status", "state",
                    Map.of("proxy", "servers", "server", "c-" + DOWN_BACKEND, "state", "UP"), DOWN_BACKEND));

            ExecutionPlan plan = plan(container, series);

            CounterScraper scraper = new CounterScraper(Duration.ofSeconds(5));
            try {
                // Poll until active health checks (inter=500ms, fall=2) mark the unreachable server DOWN.
                Map<String, Double> beforeTraffic = waitForHealthCheckDrop(scraper, plan);
                assertThat(beforeTraffic.get("active_backends")).isEqualTo(1.0);
                assertThat(beforeTraffic.get("up_state")).isEqualTo(1.0);
                assertThat(beforeTraffic.get("down_state")).isEqualTo(0.0);

                URI dataUri = URI.create("http://" + container.getHost() + ":"
                        + container.getMappedPort(LoadBalancerDriver.PORT) + "/health");
                try (HttpClient http = HttpClient.newHttpClient()) {
                    for (int i = 0; i < 4; i++) {
                        HttpResponse<String> response = http.send(
                                HttpRequest.newBuilder(dataUri).GET().build(),
                                HttpResponse.BodyHandlers.ofString());
                        assertThat(response.statusCode()).isEqualTo(200);
                    }
                }

                Map<String, Double> readings = scraper.scrape(plan).get(LB);
                assertThat(readings).isNotNull();
                assertThat(readings.get("requests")).isGreaterThanOrEqualTo(4.0);
                assertThat(readings.get("active_backends")).isEqualTo(1.0);
                assertThat(readings.get("up_requests")).isGreaterThanOrEqualTo(4.0);
                assertThat(readings.get("up_state")).isEqualTo(1.0);
                assertThat(readings.get("down_requests")).isEqualTo(0.0);
                assertThat(readings.get("down_state")).isEqualTo(0.0);
            } finally {
                scraper.close();
            }
        }
    }

    // Without a backend, HAProxy answers by itself. No service sees those requests, so only it can count them.
    @Test
    void countsTheRequestsItRejectsWhenNoBackendIsLeft() throws Exception {
        List<Dependency> backends = List.of(new Dependency(DOWN_BACKEND, "api-down",
                new Address(URI.create("http://localhost:9999/"), null)));
        String config = LoadBalancerDriver.renderConfig("ROUND_ROBIN", 500, 2, 2, backends);

        try (GenericContainer<?> container = loadBalancer(config)) {
            container.start();

            Map<String, MetricSeries> series = new LinkedHashMap<>(new LoadBalancerDriver("unused")
                    .counters("c-lb", null, Map.of("backends", backends)).series());
            ExecutionPlan plan = plan(container, series);
            CounterScraper scraper = new CounterScraper(Duration.ofSeconds(5));
            try (HttpClient http = HttpClient.newHttpClient()) {
                Instant deadline = Instant.now().plusSeconds(10);
                while (!Double.valueOf(0.0).equals(scraper.scrape(plan).getOrDefault(LB, Map.of())
                        .get("active_backends"))) {
                    assertThat(Instant.now()).isBefore(deadline);
                    Thread.sleep(200L);
                }
                for (int i = 0; i < 3; i++) {
                    HttpResponse<String> response = http.send(
                            HttpRequest.newBuilder(URI.create("http://" + container.getHost() + ":"
                                    + container.getMappedPort(LoadBalancerDriver.PORT) + "/")).GET().build(),
                            HttpResponse.BodyHandlers.ofString());
                    assertThat(response.statusCode()).isEqualTo(503);
                }

                Map<String, Double> readings = scraper.scrape(plan).get(LB);
                assertThat(readings)
                        .containsEntry("requests", 3.0)
                        .containsEntry("errors", 3.0)
                        .containsEntry("backend:" + DOWN_BACKEND + ":requests", 0.0);
            } finally {
                scraper.close();
            }
        }
    }

    @Test
    void failsOverGetAndPostBeforeEvictionWhenBackendAcceptsAndClosesLikeToxiproxy() throws Exception {
        // Long check interval (30s) ensures requests hit the accept-then-close server BEFORE health checks evict it.
        // Using a real Docker network alias keeps HAProxy's Docker DNS resolver happy while the peer closes every TCP
        // connection immediately, matching Toxiproxy's behavior when an upstream container is stopped.
        List<Dependency> backends = List.of(
                new Dependency(DOWN_BACKEND, "api-dead-via-proxy",
                        new Address(URI.create("http://dead-proxy:8080/"), null)),
                new Dependency(HEALTHY_BACKEND, "api-up",
                        new Address(URI.create("http://127.0.0.1:8404/"), null)));
        String config = LoadBalancerDriver.renderConfig("ROUND_ROBIN", 30_000, 2, 2, backends);

        try (Network network = Network.newNetwork();
                GenericContainer<?> deadProxy = new GenericContainer<>("busybox:1.37")
                        .withNetwork(network)
                        .withNetworkAliases("dead-proxy")
                        .withCommand("sh", "-c",
                                "touch /tmp/alive /tmp/hits && exec nc -lk -p 8080 -e sh -c "
                                        + "'if [ -f /tmp/alive ]; then printf \"HTTP/1.1 200 OK\\r\\nContent-Length: 2\\r\\n\\r\\nok\"; "
                                        + "else echo 1 >> /tmp/hits; fi'");
                GenericContainer<?> container = loadBalancer(config).withNetwork(network)) {
            deadProxy.start();
            container.start();

            URI metricsUri = URI.create("http://" + container.getHost() + ":"
                    + container.getMappedPort(LoadBalancerDriver.STATS_PORT) + "/metrics?scope=backend&scope=server");
            try (HttpClient http = HttpClient.newHttpClient()) {
                HttpResponse<String> metrics = http.send(
                        HttpRequest.newBuilder(metricsUri).GET().build(),
                        HttpResponse.BodyHandlers.ofString());
                assertThat(metrics.body()).contains("haproxy_backend_active_servers{proxy=\"servers\"} 2");
            }

            // Simulate the backend stopping behind Toxiproxy: TCP connections still accept, then close immediately.
            ExecResult killBackend = deadProxy.execInContainer("rm", "/tmp/alive");
            assertThat(killBackend.getExitCode()).as(killBackend.getStderr()).isZero();

            URI dataUri = URI.create("http://" + container.getHost() + ":"
                    + container.getMappedPort(LoadBalancerDriver.PORT) + "/health");
            int hitsBefore = countHits(deadProxy);
            for (int i = 0; i < 6; i++) {
                try (HttpClient http = HttpClient.newHttpClient()) {
                    HttpResponse<String> get = http.send(
                            HttpRequest.newBuilder(dataUri).GET().build(),
                            HttpResponse.BodyHandlers.ofString());
                    assertThat(get.statusCode()).isEqualTo(200);
                }
            }
            int hitsAfterGets = countHits(deadProxy);
            assertThat(hitsAfterGets).isGreaterThan(hitsBefore);

            for (int i = 0; i < 6; i++) {
                try (HttpClient http = HttpClient.newHttpClient()) {
                    HttpResponse<String> post = http.send(
                            HttpRequest.newBuilder(dataUri)
                                    .header("Content-Type", "application/json")
                                    .POST(HttpRequest.BodyPublishers.ofString("{\"name\":\"item\",\"quantity\":1}"))
                                    .build(),
                            HttpResponse.BodyHandlers.ofString());
                    assertThat(post.statusCode()).isEqualTo(200);
                }
            }
            int hitsAfterPosts = countHits(deadProxy);
            assertThat(hitsAfterPosts).isGreaterThan(hitsAfterGets);

            try (HttpClient http = HttpClient.newHttpClient()) {
                HttpResponse<String> metrics = http.send(
                        HttpRequest.newBuilder(metricsUri).GET().build(),
                        HttpResponse.BodyHandlers.ofString());
                assertThat(metrics.body()).contains("haproxy_backend_active_servers{proxy=\"servers\"} 2");
            }
        }
    }

    private static GenericContainer<?> loadBalancer(String config) {
        ImageFromDockerfile image = new ImageFromDockerfile("infracture-test-load-balancer", true)
                .withFileFromPath(".", Path.of("../load-balancer").toAbsolutePath().normalize());
        return new GenericContainer<>(image)
                .withExposedPorts(LoadBalancerDriver.PORT, LoadBalancerDriver.STATS_PORT)
                .withEnv("HAPROXY_CONFIG", config)
                .withCreateContainerCmdModifier(cmd -> cmd.getHostConfig()
                        .withReadonlyRootfs(true)
                        .withTmpFs(Map.of("/tmp", "rw,nosuid,nodev"))
                        .withCapDrop(com.github.dockerjava.api.model.Capability.ALL)
                        .withSecurityOpts(List.of("no-new-privileges:true")))
                .waitingFor(Wait.forHttp("/health").forPort(LoadBalancerDriver.STATS_PORT)
                        .forStatusCode(200).withStartupTimeout(Duration.ofSeconds(30)));
    }

    private static ExecutionPlan plan(GenericContainer<?> container, Map<String, MetricSeries> series) {
        URI metricsUri = URI.create("http://" + container.getHost() + ":"
                + container.getMappedPort(LoadBalancerDriver.STATS_PORT)
                + "/metrics?scope=backend&scope=server");
        return new ExecutionPlan("test-lb", Map.of(), List.of(
                new Node(LB, "c-lb", new Container("infracture/load-balancer:0.1.0", null, null, List.of()),
                        new Wiring(Map.of(), Map.of(), List.of()),
                        new HttpProbe(LoadBalancerDriver.STATS_PORT, "/health", 2, 2, 15, 30),
                        null, new Counters(metricsUri, series), new Limits(0.5, 384L << 20, 200))),
                null);
    }

    private static int countHits(GenericContainer<?> deadProxy) throws Exception {
        ExecResult result = deadProxy.execInContainer("sh", "-c", "wc -l < /tmp/hits");
        assertThat(result.getExitCode()).as(result.getStderr()).isZero();
        return Integer.parseInt(result.getStdout().trim());
    }

    private static Map<String, Double> waitForHealthCheckDrop(CounterScraper scraper, ExecutionPlan plan)
            throws InterruptedException {
        Instant deadline = Instant.now().plusSeconds(10);
        Map<String, Double> latest = Map.of();
        while (Instant.now().isBefore(deadline)) {
            latest = scraper.scrape(plan).getOrDefault(LB, Map.of());
            if (Double.valueOf(0.0).equals(latest.get("down_state"))
                    && Double.valueOf(1.0).equals(latest.get("up_state"))) {
                return latest;
            }
            Thread.sleep(200L);
        }
        return latest;
    }
}
