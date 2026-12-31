package es.codeurjc.infracture.execution.domain;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonSubTypes;
import com.fasterxml.jackson.annotation.JsonTypeInfo;
import java.net.URI;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

// What one execution runs, in Infracture's own terms: a service per node and, optionally, the load. The plan
// compiler builds it from the snapshot and the runtime engine is the only place that turns it into Compose.
// It is stored as evidence of what ran, so it never holds secrets.
public record ExecutionPlan(
        String project,
        Map<String, String> labels,
        List<Node> nodes,
        Load load,
        @JsonInclude(JsonInclude.Include.NON_NULL) Proxy proxy) {

    public ExecutionPlan(String project, Map<String, String> labels, List<Node> nodes, Load load) {
        this(project, labels, nodes, load, null);
    }

    public ExecutionPlan {
        labels = ordered(labels);
        nodes = List.copyOf(nodes);
    }

    private static Map<String, String> ordered(Map<String, String> map) {
        return Collections.unmodifiableMap(new LinkedHashMap<>(map));
    }

    public Node node(UUID key) {
        return nodes.stream().filter(node -> node.key().equals(key)).findFirst()
                .orElseThrow(() -> new IllegalArgumentException("The plan has no node " + key));
    }

    // One node of the canvas as a running service.
    public record Node(
            UUID key,
            // The name the node answers to on the execution network.
            String host,
            Container container,
            Wiring wiring,
            Probe health,
            // Where the backend asks the running node for its real response, or null when there is nothing to ask.
            URI evidence,
            // Where the backend scrapes Prometheus counters for this node, or null when it publishes none.
            Counters counters,
            Limits limits) {

        public Node {
            Objects.requireNonNull(container, "container");
            Objects.requireNonNull(wiring, "wiring");
        }
    }

    // How a scraped Prometheus series behaves: counters accumulate over time (total + rate/s), while gauges
    // report an instantaneous level (latest value only, never a rate).
    public enum MetricKind {
        COUNTER,
        GAUGE
    }

    // One Prometheus series scraped for a node: the raw Prometheus metric name, its kind (COUNTER or GAUGE),
    // optional display unit, optional Prometheus label matcher (empty sums across all label sets), and optional
    // subject component key when the series reports on another node (such as a Load Balancer backend).
    public record MetricSeries(
            String metric,
            MetricKind kind,
            @JsonInclude(JsonInclude.Include.NON_NULL) String unit,
            @JsonInclude(JsonInclude.Include.NON_EMPTY) Map<String, String> labels,
            @JsonInclude(JsonInclude.Include.NON_NULL) UUID subject) {

        public MetricSeries {
            Objects.requireNonNull(metric, "metric");
            Objects.requireNonNull(kind, "kind");
            labels = labels == null || labels.isEmpty() ? Map.of() : ordered(labels);
        }

        public MetricSeries(String metric, MetricKind kind, String unit) {
            this(metric, kind, unit, Map.of(), null);
        }

        public static MetricSeries counter(String metric) {
            return new MetricSeries(metric, MetricKind.COUNTER, null, Map.of(), null);
        }

        public static MetricSeries counter(String metric, String unit) {
            return new MetricSeries(metric, MetricKind.COUNTER, unit, Map.of(), null);
        }

        public static MetricSeries counter(String metric, String unit, Map<String, String> labels, UUID subject) {
            return new MetricSeries(metric, MetricKind.COUNTER, unit, labels, subject);
        }

        public static MetricSeries gauge(String metric, String unit) {
            return new MetricSeries(metric, MetricKind.GAUGE, unit, Map.of(), null);
        }

        public static MetricSeries gauge(String metric, String unit, Map<String, String> labels, UUID subject) {
            return new MetricSeries(metric, MetricKind.GAUGE, unit, labels, subject);
        }
    }

    // Where a node exposes its Prometheus metrics and how each Infracture metric name maps to its series.
    public record Counters(URI endpoint, Map<String, MetricSeries> series) {

        public Counters {
            Objects.requireNonNull(endpoint, "endpoint");
            series = Collections.unmodifiableMap(new LinkedHashMap<>(series));
        }
    }

    // How long written data lasts. EPHEMERAL lives in memory and is emptied when the container stops.
    // PERSISTENT survives container restarts, but never outlives the execution.
    public enum StorageKind {
        EPHEMERAL,
        PERSISTENT
    }

    public record Storage(String path, StorageKind kind) {

        public Storage {
            Objects.requireNonNull(path, "path");
            Objects.requireNonNull(kind, "kind");
            if (!path.startsWith("/")) {
                throw new IllegalArgumentException("Storage path must be absolute: " + path);
            }
        }

        public static Storage ephemeral(String path) {
            return new Storage(path, StorageKind.EPHEMERAL);
        }

        public static Storage persistent(String path) {
            return new Storage(path, StorageKind.PERSISTENT);
        }
    }

    public record Container(
            String image,
            List<String> command,
            RunAs user,
            List<Storage> storage) {

        public Container {
            command = command == null ? null : List.copyOf(command);
            storage = List.copyOf(storage);
            if (!storage.isEmpty() && user == null) {
                throw new IllegalArgumentException("Storage needs a fixed user to own it");
            }
        }
    }

    public record Wiring(
            Map<String, String> environment,
            Map<String, UUID> secrets,
            List<UUID> dependencies) {

        public Wiring {
            environment = ordered(environment);
            secrets = Collections.unmodifiableMap(new LinkedHashMap<>(secrets));
            dependencies = List.copyOf(dependencies);
        }
    }

    public record RunAs(int uid, int gid) {
    }

    @JsonTypeInfo(use = JsonTypeInfo.Id.NAME, property = "type")
    @JsonSubTypes({ @JsonSubTypes.Type(value = HttpProbe.class, name = "http"),
            @JsonSubTypes.Type(value = CommandProbe.class, name = "command") })
    public sealed interface Probe permits HttpProbe, CommandProbe {

        int intervalSeconds();

        int timeoutSeconds();

        int retries();

        int startPeriodSeconds();
    }

    // The service is healthy once GET http://127.0.0.1:port path answers inside its own container.
    public record HttpProbe(int port, String path, int intervalSeconds, int timeoutSeconds, int retries,
            int startPeriodSeconds) implements Probe {
    }

    public record CommandProbe(List<String> command, int intervalSeconds, int timeoutSeconds, int retries,
            int startPeriodSeconds) implements Probe {

        public CommandProbe {
            command = List.copyOf(command);
        }
    }

    public record Limits(double cpus, long memoryBytes, int pids) {
    }

    public record Load(String image, List<String> command, Map<String, String> environment, UUID target,
            Limits limits) {

        public Load {
            command = command == null ? null : List.copyOf(command);
            environment = ordered(environment);
        }
    }

    // Infrastructure proxy that fronts every inter-component and workload connection for this execution.
    // Null when the execution has no connections and no workload, or for pre-0.2 stored plans.
    public record Proxy(
            String image,
            String host,
            int apiPort,
            RunAs user,
            Limits limits,
            List<Route> routes) {

        public Proxy {
            Objects.requireNonNull(image, "image");
            Objects.requireNonNull(host, "host");
            Objects.requireNonNull(user, "user");
            Objects.requireNonNull(limits, "limits");
            routes = List.copyOf(routes);
            if (apiPort <= 0 || apiPort > 65535) {
                throw new IllegalArgumentException("Proxy API port must be between 1 and 65535");
            }
            if (routes.isEmpty()) {
                throw new IllegalArgumentException("Proxy requires at least one route");
            }
        }
    }

    // One TCP route through the proxy: callers connect to alias:listenPort and the proxy dials upstream.
    public record Route(String key, String alias, int listenPort, String upstream) {

        public Route {
            Objects.requireNonNull(key, "key");
            Objects.requireNonNull(alias, "alias");
            Objects.requireNonNull(upstream, "upstream");
            if (listenPort <= 1024 || listenPort > 65535) {
                throw new IllegalArgumentException("Route listen port must be between 1025 and 65535");
            }
        }
    }
}
