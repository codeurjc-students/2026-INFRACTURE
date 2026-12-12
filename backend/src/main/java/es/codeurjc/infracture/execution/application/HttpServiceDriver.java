package es.codeurjc.infracture.execution.application;

import es.codeurjc.infracture.catalog.application.PostgresqlDefinition;
import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.execution.domain.ExecutedComponent;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Container;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Counters;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.HttpProbe;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.MetricSeries;
import java.net.URI;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

// Runs an HTTP Service node on the demo-app image.
@Component
class HttpServiceDriver implements ComponentDriver {

    private static final int PORT = 8080;
    private static final String DATABASE_PORT = "database";
    private static final String CACHE_PORT = "cache";
    private static final String QUEUE_PORT = "queue";
    private static final String DOWNSTREAM_PORT = "downstream";
    private static final String TASKS_UNIT = "tasks";

    private final String image;

    HttpServiceDriver(@Value("${infracture.execution.http-service-image:infracture/demo-app:0.1.0}") String image) {
        this.image = image;
    }

    @Override
    public ComponentType type() {
        return ComponentType.HTTP_SERVICE;
    }

    @Override
    public Set<String> profiles() {
        return Set.of("STATELESS", "DATABASE_CRUD", "CACHE_ASIDE", "QUEUE_PRODUCER", "DOWNSTREAM_HTTP");
    }

    @Override
    public Set<String> ports() {
        return Set.of(DATABASE_PORT, CACHE_PORT, QUEUE_PORT, DOWNSTREAM_PORT);
    }

    @Override
    public Service service(ExecutedComponent component, Map<String, List<Dependency>> dependencies) {
        Map<String, Integer> parameters = component.getParameters();
        Map<String, String> environment = new LinkedHashMap<>();
        environment.put("APP_ROLE", "http");
        environment.put("APP_MODE", component.getProfile());
        environment.put("COMPONENT_NAME", component.getName());
        environment.put("RESPONSE_DELAY_MS", String.valueOf(parameters.getOrDefault("responseDelayMs", 0)));
        environment.put("RESPONSE_JITTER_MS", String.valueOf(parameters.getOrDefault("responseJitterMs", 0)));
        environment.put("MAX_CONCURRENT_REQUESTS",
                String.valueOf(parameters.getOrDefault("maxConcurrentRequests", 20)));
        environment.put("ERROR_RATE_PERCENT", String.valueOf(parameters.getOrDefault("errorRatePercent", 0)));
        Map<String, UUID> secrets = new LinkedHashMap<>();
        Dependency database = ComponentDriver.single(dependencies, DATABASE_PORT);
        if (database != null) {
            environment.put("DATABASE_URL", database.address().url().toString());
            environment.put("DATABASE_USER", database.address().user());
            environment.put("INITIAL_ITEMS", String.valueOf(PostgresqlDefinition.INITIAL_ITEMS));
            environment.put("DATABASE_QUERY_DELAY_MS",
                    String.valueOf(database.parameters().getOrDefault("queryDelayMs", 0)));
            secrets.put("DATABASE_PASSWORD", database.key());
        }
        Dependency cache = ComponentDriver.single(dependencies, CACHE_PORT);
        if (cache != null) {
            environment.put("CACHE_URL", cache.address().url().toString());
            environment.put("CACHE_TTL_SECONDS", String.valueOf(parameters.getOrDefault("cacheTtlSeconds", 60)));
            secrets.put("CACHE_PASSWORD", cache.key());
        }
        Dependency queue = ComponentDriver.single(dependencies, QUEUE_PORT);
        if (queue != null) {
            environment.put("QUEUE_URL", queue.address().url().toString());
            environment.put("QUEUE_USER", queue.address().user());
            secrets.put("QUEUE_PASSWORD", queue.key());
        }
        Dependency downstream = ComponentDriver.single(dependencies, DOWNSTREAM_PORT);
        if (downstream != null) {
            environment.put("DOWNSTREAM_URL", downstream.address().url().toString());
            environment.put("DOWNSTREAM_NAME", downstream.name());
            environment.put("DOWNSTREAM_KEY", downstream.key().toString());
            environment.put("DOWNSTREAM_TIMEOUT_MS",
                    String.valueOf(parameters.getOrDefault("downstreamTimeoutMs", 3000)));
        }
        return new Service(new Container(image, null, null, List.of()), environment, secrets,
                new HttpProbe(PORT, "/health", 2, 2, 15, 60));
    }

    @Override
    public URI evidence(String host) {
        return httpUrl(host);
    }

    @Override
    public Counters counters(String host, ExecutedComponent component, Map<String, List<Dependency>> dependencies) {
        Map<String, MetricSeries> series = new LinkedHashMap<>();
        series.put("requests", MetricSeries.counter("infracture_requests_total"));
        series.put("errors", MetricSeries.counter("infracture_request_errors_total"));
        series.put("requests_rejected", MetricSeries.counter("infracture_requests_rejected_total"));
        if ("DATABASE_CRUD".equals(component.getProfile())) {
            series.put("database_queries", MetricSeries.counter("infracture_database_queries_total"));
        } else if ("CACHE_ASIDE".equals(component.getProfile())) {
            series.put("cache_hits", MetricSeries.counter("infracture_cache_hits_total"));
            series.put("cache_misses", MetricSeries.counter("infracture_cache_misses_total"));
            series.put("cache_errors", MetricSeries.counter("infracture_cache_errors_total"));
            series.put("database_queries", MetricSeries.counter("infracture_database_queries_total"));
        } else if ("QUEUE_PRODUCER".equals(component.getProfile())) {
            series.put("tasks_published", MetricSeries.counter("infracture_tasks_published_total", TASKS_UNIT));
            series.put("tasks_publish_failed",
                    MetricSeries.counter("infracture_tasks_publish_failed_total", TASKS_UNIT));
        } else if ("DOWNSTREAM_HTTP".equals(component.getProfile())) {
            series.put("downstream_calls", MetricSeries.counter("infracture_downstream_calls_total"));
            series.put("downstream_failures", MetricSeries.counter("infracture_downstream_failures_total"));
            series.put("downstream_timeouts", MetricSeries.counter("infracture_downstream_timeouts_total"));
        }
        return new Counters(URI.create("http://" + host + ":" + PORT + "/metrics"), series);
    }

    @Override
    public URI httpUrl(String host) {
        return URI.create("http://" + host + ":" + PORT + "/");
    }

    @Override
    public Address address(String host) {
        return new Address(httpUrl(host), null);
    }
}
