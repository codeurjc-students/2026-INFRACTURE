package es.codeurjc.infracture.execution.application;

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

// Runs a Worker node on the shared demo-app image in worker/CONSUMER mode.
// Exposes no HTTP load endpoint or business evidence; only Actuator /health and /metrics run inside the container.
@Component
class WorkerDriver implements ComponentDriver {

    private static final int PORT = 8080;
    private static final String QUEUE_PORT = "queue";
    private static final String RESULT_PORT = "result";
    private static final int RESULT_TTL_SECONDS = 1800;
    private static final String TASKS_UNIT = "tasks";
    private static final String RESULTS_UNIT = "results";
    private static final String MILLISECONDS_UNIT = "ms";

    private final String image;

    WorkerDriver(@Value("${infracture.execution.http-service-image:infracture/demo-app:0.1.0}") String image) {
        this.image = image;
    }

    @Override
    public ComponentType type() {
        return ComponentType.WORKER;
    }

    @Override
    public Set<String> profiles() {
        return Set.of("CONSUMER");
    }

    @Override
    public Set<String> ports() {
        return Set.of(QUEUE_PORT, RESULT_PORT);
    }

    @Override
    public Service service(ExecutedComponent component, Map<String, List<Dependency>> dependencies) {
        Dependency queue = ComponentDriver.single(dependencies, QUEUE_PORT);
        if (queue == null) {
            throw new IllegalStateException("Worker CONSUMER requires a queue dependency");
        }
        Map<String, Integer> parameters = component.getParameters();
        Map<String, String> environment = new LinkedHashMap<>();
        environment.put("APP_ROLE", "worker");
        environment.put("APP_MODE", component.getProfile());
        environment.put("COMPONENT_NAME", component.getName());
        environment.put("PROCESSING_MS", String.valueOf(parameters.getOrDefault("processingMs", 100)));
        environment.put("CONCURRENCY", String.valueOf(parameters.getOrDefault("concurrency", 1)));
        environment.put("FAILURE_PERCENT", String.valueOf(parameters.getOrDefault("failurePercent", 0)));
        environment.put("MAX_ATTEMPTS", String.valueOf(parameters.getOrDefault("maxAttempts", 3)));
        environment.put("QUEUE_URL", queue.address().url().toString());
        environment.put("QUEUE_USER", queue.address().user());
        Map<String, UUID> secrets = new LinkedHashMap<>();
        secrets.put("QUEUE_PASSWORD", queue.key());
        Dependency result = ComponentDriver.single(dependencies, RESULT_PORT);
        if (result != null) {
            URI resultUrl = result.address().url();
            environment.put("RESULT_URL", resultUrl.toString());
            if (result.address().user() != null) {
                environment.put("RESULT_USER", result.address().user());
            }
            if ("postgresql".equals(resultUrl.getScheme())) {
                environment.put("RESULT_QUERY_DELAY_MS",
                        String.valueOf(result.parameters().getOrDefault("queryDelayMs", 0)));
            } else if ("redis".equals(resultUrl.getScheme())) {
                environment.put("RESULT_TTL_SECONDS", String.valueOf(RESULT_TTL_SECONDS));
            }
            secrets.put("RESULT_PASSWORD", result.key());
        }
        return new Service(new Container(image, null, null, List.of()), environment, secrets,
                new HttpProbe(PORT, "/health", 2, 2, 15, 60));
    }

    @Override
    public Counters counters(String host, ExecutedComponent component, Map<String, List<Dependency>> dependencies) {
        Map<String, MetricSeries> series = new LinkedHashMap<>();
        series.put("tasks_completed", MetricSeries.counter("infracture_worker_tasks_completed_total", TASKS_UNIT));
        series.put("tasks_retried", MetricSeries.counter("infracture_worker_tasks_retried_total", TASKS_UNIT));
        series.put("tasks_failed", MetricSeries.counter("infracture_worker_tasks_failed_total", TASKS_UNIT));
        if (ComponentDriver.single(dependencies, RESULT_PORT) != null) {
            series.put("results_written",
                    MetricSeries.counter("infracture_worker_results_written_total", RESULTS_UNIT));
            series.put("results_write_failed",
                    MetricSeries.counter("infracture_worker_results_write_failed_total", RESULTS_UNIT));
        }
        series.put("processing_time_avg_ms",
                MetricSeries.gauge("infracture_worker_processing_time_avg_ms", MILLISECONDS_UNIT));
        return new Counters(URI.create("http://" + host + ":" + PORT + "/metrics"), series);
    }
}
