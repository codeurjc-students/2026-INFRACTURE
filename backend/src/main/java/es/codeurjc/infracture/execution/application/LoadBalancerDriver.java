package es.codeurjc.infracture.execution.application;

import es.codeurjc.infracture.catalog.application.LoadBalancerDefinition;
import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.execution.domain.ExecutedComponent;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Container;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Counters;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.HttpProbe;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Limits;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.MetricSeries;
import java.net.URI;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

// Runs an HAProxy Load Balancer node on Infracture's fixed load-balancer image. The configuration is rendered
// deterministically from validated integer parameters and internal c-<uuid> host names; no user text enters it.
@Component
class LoadBalancerDriver implements ComponentDriver {

    static final int PORT = 8080;
    static final int STATS_PORT = 8404;
    static final String BACKENDS_PORT = LoadBalancerDefinition.BACKENDS_PORT;
    static final String PROXY_NAME = "servers";
    static final String STATE_UNIT = "state";
    private static final String DEFAULT_IMAGE = "infracture/load-balancer:0.1.0";
    private static final Pattern SAFE_HOST = Pattern.compile("[a-z0-9][a-z0-9.-]*");

    private final String image;

    LoadBalancerDriver(@Value("${infracture.execution.load-balancer-image:" + DEFAULT_IMAGE + "}") String image) {
        this.image = image;
    }

    @Override
    public ComponentType type() {
        return ComponentType.LOAD_BALANCER;
    }

    @Override
    public Set<String> profiles() {
        return Set.of("ROUND_ROBIN", "LEAST_CONNECTIONS");
    }

    @Override
    public Set<String> ports() {
        return Set.of(BACKENDS_PORT);
    }

    static final Limits LIMITS = new Limits(0.25, 128L << 20, 64);

    @Override
    public Limits limits() {
        return LIMITS;
    }

    @Override
    public Service service(ExecutedComponent component, Map<String, List<Dependency>> dependencies) {
        List<Dependency> backends = dependencies.getOrDefault(BACKENDS_PORT, List.of());
        String config = renderConfig(
                component.getProfile(),
                parameter(component, "healthCheckIntervalMs"),
                parameter(component, "unhealthyThreshold"),
                parameter(component, "healthyThreshold"),
                backends);
        Map<String, String> environment = new LinkedHashMap<>();
        environment.put("HAPROXY_CONFIG", config);
        return new Service(new Container(image, null, null, List.of()), environment, Map.of(),
                new HttpProbe(STATS_PORT, "/health", 2, 2, 15, 30));
    }

    @Override
    public URI evidence(String host) {
        return httpUrl(host);
    }

    @Override
    public Counters counters(String host, ExecutedComponent component, Map<String, List<Dependency>> dependencies) {
        Map<String, MetricSeries> series = new LinkedHashMap<>();
        series.put("requests", MetricSeries.counter("haproxy_backend_http_requests_total", null,
                Map.of("proxy", PROXY_NAME), null));
        // Its own 503s when no backend is left, and the errors of the services it passes on.
        series.put("errors", MetricSeries.counter("haproxy_backend_http_responses_total", null,
                Map.of("proxy", PROXY_NAME, "code", "5xx"), null));
        series.put("active_backends", MetricSeries.gauge("haproxy_backend_active_servers", null,
                Map.of("proxy", PROXY_NAME), null));
        for (Dependency backend : dependencies.getOrDefault(BACKENDS_PORT, List.of())) {
            String server = serverName(backend);
            series.put("backend:" + backend.key() + ":requests", MetricSeries.counter(
                    "haproxy_server_http_requests_total", null,
                    Map.of("proxy", PROXY_NAME, "server", server), backend.key()));
            series.put("backend:" + backend.key() + ":up", MetricSeries.gauge(
                    "haproxy_server_status", STATE_UNIT,
                    Map.of("proxy", PROXY_NAME, "server", server, "state", "UP"), backend.key()));
        }
        return new Counters(URI.create("http://" + host + ":" + STATS_PORT + "/metrics?scope=backend&scope=server"),
                series);
    }

    @Override
    public URI httpUrl(String host) {
        return URI.create("http://" + host + ":" + PORT + "/");
    }

    @Override
    public Address address(String host) {
        return new Address(httpUrl(host), null);
    }

    static String renderConfig(String profile, int healthCheckIntervalMs, int unhealthyThreshold,
            int healthyThreshold, List<Dependency> backends) {
        String algorithm = switch (profile) {
            case "ROUND_ROBIN" -> "roundrobin";
            case "LEAST_CONNECTIONS" -> "leastconn";
            default -> throw new IllegalStateException("Unsupported Load Balancer profile " + profile);
        };
        if (backends.isEmpty()) {
            throw new IllegalStateException("Load Balancer requires at least one backend");
        }
        if (healthCheckIntervalMs <= 0 || unhealthyThreshold <= 0 || healthyThreshold <= 0) {
            throw new IllegalStateException("Load Balancer health check parameters must be positive");
        }
        StringBuilder config = new StringBuilder();
        config.append("""
                global
                    log stdout format raw local0
                    nbthread 1
                    maxconn 2000
                    hard-stop-after 5s

                defaults
                    mode http
                    log global
                    option httplog
                    option dontlog-normal
                    option http-buffer-request
                    option redispatch 1
                    retries 2
                    retry-on conn-failure empty-response
                    timeout connect 2s
                    timeout client 30s
                    timeout server 30s
                    timeout http-request 10s
                    timeout check 2s

                resolvers docker
                    parse-resolv-conf
                    resolve_retries 3
                    timeout resolve 1s
                    timeout retry 1s
                    hold valid 2s
                    hold nx 2s
                    hold other 2s
                    hold refused 2s
                    hold timeout 2s

                frontend stats
                    bind *:%d
                    http-request use-service prometheus-exporter if { path /metrics }
                    http-request return status 200 content-type text/plain string "ok" if { path /health }
                    http-request deny deny_status 404

                frontend http_in
                    bind *:%d
                    default_backend %s

                backend %s
                    balance %s
                    option httpchk
                    http-check send meth GET uri /health
                    http-check expect status 200
                    default-server resolvers docker resolve-prefer ipv4 init-addr libc,none check inter %dms fall %d rise %d
                """.formatted(STATS_PORT, PORT, PROXY_NAME, PROXY_NAME, algorithm, healthCheckIntervalMs,
                unhealthyThreshold, healthyThreshold));
        for (Dependency backend : backends) {
            String server = serverName(backend);
            String host = backendHost(backend);
            int port = backendPort(backend);
            config.append("    server ").append(server).append(' ').append(host).append(':').append(port).append('\n');
        }
        return config.toString();
    }

    static String serverName(Dependency backend) {
        return "c-" + backend.key();
    }

    private static int parameter(ExecutedComponent component, String name) {
        Integer value = component.getParameters().get(name);
        if (value == null) {
            throw new IllegalStateException("Load Balancer requires parameter " + name);
        }
        return value;
    }

    private static String backendHost(Dependency backend) {
        String host = backend.address().url().getHost();
        if (host == null || !SAFE_HOST.matcher(host).matches()) {
            throw new IllegalStateException("Invalid backend host: " + host);
        }
        return host;
    }

    private static int backendPort(Dependency backend) {
        int port = backend.address().url().getPort();
        return port > 0 ? port : 80;
    }
}
