package es.codeurjc.infracture.examples.application;

import es.codeurjc.infracture.catalog.application.ContractCatalog;
import es.codeurjc.infracture.catalog.domain.ComponentConfiguration;
import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.catalog.domain.ParameterContract;
import es.codeurjc.infracture.project.application.ProjectDraft;
import es.codeurjc.infracture.project.application.ProjectDraft.ScenarioDraft;
import es.codeurjc.infracture.project.domain.ComponentDraft;
import es.codeurjc.infracture.project.domain.Connection;
import es.codeurjc.infracture.project.domain.ProjectVisibility;
import es.codeurjc.infracture.project.domain.Workload;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.stereotype.Component;

// The content of the examples. Every parameter starts with the default of its contract, and each example only
// states what it changes. The keys identify an example for good: renaming one would load it again.
@Component
public class ExampleData {

    private static final int SEED = 42;
    private static final double COLUMN = 320;
    private static final double ROW = 300;

    private final ContractCatalog contracts;
    private final List<ExampleAccount> accounts;

    public ExampleData(ContractCatalog contracts) {
        this.contracts = contracts;
        this.accounts = List.of(marta(), iker());
    }

    public record ExampleAccount(String key, String username, String displayName, String email,
            List<ExampleProject> projects) {

        String avatarKey() {
            return key + "/avatar";
        }

        String projectKey(ExampleProject project) {
            return key + "/" + project.key();
        }
    }

    public record ExampleProject(String key, ProjectDraft draft) {
    }

    public List<ExampleAccount> accounts() {
        return accounts;
    }

    private ExampleAccount marta() {
        return new ExampleAccount("marta", "marta", "Marta", "marta@example.com", List.of(
                publicProject("hello-http", "Hello HTTP", "The smallest experiment: one service and a steady load.",
                        new Graph()
                                .http("api", "STATELESS", 0, 0)
                                .load("CONSTANT_HTTP", "api")
                                .scenario("First experiment", "Run it and watch requests, latency and CPU.")),
                publicProject("crud-api", "CRUD API", "A service that reads and writes items in PostgreSQL.",
                        new Graph()
                                .http("items-api", "DATABASE_CRUD", 0, 0)
                                .postgresql("items-db", 1, 0)
                                .connect("items-api", "database", "items-db")
                                .load("WEIGHTED_CRUD", "items-api")
                                .scenario("Mixed traffic", "60% reads, 20% creations and 20% updates.")),
                publicProject("cache-aside-api", "Cache-aside API", "Redis answers repeated reads before PostgreSQL.",
                        cacheAside(60)
                                .load("REPEATED_READ", "catalogue-api")
                                .scenario("Warm cache", "Compare cache hits with misses as the load repeats items.")),
                publicProject("background-tasks", "Background tasks", "Slow work leaves the request through a queue.",
                        taskQueue(Map.of())
                                .postgresql("results-db", 3, 0)
                                .connect("worker", "result", "results-db")
                                .load("TASK_PRODUCER", "tasks-api")
                                .scenario("Queue and Worker", "The Worker keeps up and stores each result.")),
                publicProject("round-robin", "Round robin", "A load balancer that takes turns between equal services.",
                        new Graph()
                                .loadBalancer("balancer", "ROUND_ROBIN", 0, 1)
                                .http("api-1", "STATELESS", 1, 0)
                                .http("api-2", "STATELESS", 1, 1)
                                .http("api-3", "STATELESS", 1, 2)
                                .connect("balancer", "backends", "api-1")
                                .connect("balancer", "backends", "api-2")
                                .connect("balancer", "backends", "api-3")
                                .load("CONSTANT_HTTP", "balancer", Map.of("requestsPerSecond", 15))
                                .scenario("Three equal services", "Each service receives a third of the requests.")),
                publicProject("least-connections", "Least connections",
                        "A load balancer that avoids the service that is busy.",
                        new Graph()
                                .loadBalancer("balancer", "LEAST_CONNECTIONS", 0, 0)
                                .http("fast-api", "STATELESS", 1, 0, Map.of("responseDelayMs", 20))
                                .http("slow-api", "STATELESS", 1, 1, Map.of("responseDelayMs", 1000))
                                .connect("balancer", "backends", "fast-api")
                                .connect("balancer", "backends", "slow-api")
                                .load("CONSTANT_HTTP", "balancer", Map.of("requestsPerSecond", 20, "virtualUsers", 20))
                                .scenario("Fast and slow", "The fast service takes most of the requests.")),
                publicProject("service-chain", "Service chain", "One service waits for another before it answers.",
                        new Graph()
                                .http("gateway", "DOWNSTREAM_HTTP", 0, 0)
                                .http("orders-api", "STATELESS", 1, 0, Map.of("responseDelayMs", 150))
                                .connect("gateway", "downstream", "orders-api")
                                .load("CONSTANT_HTTP", "gateway")
                                .scenario("Gateway and orders", "The delay of the second service reaches the first.")),
                publicProject("complete-platform", "Complete platform", "All six component types in one experiment.",
                        new Graph()
                                .loadBalancer("balancer", "ROUND_ROBIN", 0, 0)
                                .http("tasks-api-1", "QUEUE_PRODUCER", 1, 0)
                                .http("tasks-api-2", "QUEUE_PRODUCER", 1, 1)
                                .rabbitmq("tasks-queue", 2, 0)
                                .worker("db-worker", 3, 0, Map.of())
                                .worker("cache-worker", 3, 1, Map.of())
                                .postgresql("results-db", 4, 0)
                                .redis("results-cache", 4, 1)
                                .connect("balancer", "backends", "tasks-api-1")
                                .connect("balancer", "backends", "tasks-api-2")
                                .connect("tasks-api-1", "queue", "tasks-queue")
                                .connect("tasks-api-2", "queue", "tasks-queue")
                                .connect("db-worker", "queue", "tasks-queue")
                                .connect("cache-worker", "queue", "tasks-queue")
                                .connect("db-worker", "result", "results-db")
                                .connect("cache-worker", "result", "results-cache")
                                .load("TASK_PRODUCER", "balancer")
                                .scenario("Balanced task platform",
                                        "Two services publish tasks and two Workers share them.")),
                privateProject("load-lab", "Load lab", "The same service under eleven different conditions.",
                        loadLab("Light load", "5 requests per second.", Map.of(), Map.of()),
                        loadLab("Moderate load", "10 requests per second.", Map.of(),
                                Map.of("requestsPerSecond", 10, "virtualUsers", 5)),
                        loadLab("High load", "20 requests per second.", Map.of(),
                                Map.of("requestsPerSecond", 20, "virtualUsers", 10)),
                        loadLab("Maximum load", "50 requests per second, the highest rate.", Map.of(),
                                Map.of("requestsPerSecond", 50, "virtualUsers", 20)),
                        loadLab("Slow responses", "Every response waits 500 ms.", Map.of("responseDelayMs", 500),
                                Map.of("virtualUsers", 10)),
                        loadLab("Irregular responses", "Up to 1 s of random delay.", Map.of("responseJitterMs", 1000),
                                Map.of("virtualUsers", 10)),
                        loadLab("Too few virtual users", "One virtual user cannot send 5 requests per second.",
                                Map.of("responseDelayMs", 1000), Map.of("virtualUsers", 1)),
                        loadLab("Short burst", "50 requests per second for 10 seconds.", Map.of(),
                                Map.of("requestsPerSecond", 50, "virtualUsers", 20, "durationSeconds", 10)),
                        loadLab("Long run", "5 minutes of light load.", Map.of(), Map.of("durationSeconds", 300)),
                        loadLab("Some errors", "One in ten requests fails.", Map.of("errorRatePercent", 10),
                                Map.of("requestsPerSecond", 10, "virtualUsers", 5)),
                        loadLab("One request at a time", "Requests that arrive together are rejected.",
                                Map.of("maxConcurrentRequests", 1, "responseDelayMs", 200),
                                Map.of("requestsPerSecond", 10, "virtualUsers", 10))),
                privateProject("injected-errors", "Injected errors", "A service that fails on purpose.",
                        new Graph()
                                .http("flaky-api", "STATELESS", 0, 0, Map.of("errorRatePercent", 20))
                                .load("CONSTANT_HTTP", "flaky-api", Map.of("requestsPerSecond", 10, "virtualUsers", 10))
                                .scenario("One in five fails", "See the failed requests in the load summary.")),
                privateProject("slow-database", "Slow database", "How a slow query reaches the users of the API.",
                        new Graph()
                                .http("items-api", "DATABASE_CRUD", 0, 0)
                                .postgresql("items-db", 1, 0, Map.of("queryDelayMs", 200))
                                .connect("items-api", "database", "items-db")
                                .load("REPEATED_READ", "items-api", Map.of("requestsPerSecond", 10, "virtualUsers", 10))
                                .scenario("200 ms per query", "Every read waits for the database."))));
    }

    private ExampleAccount iker() {
        return new ExampleAccount("iker", "iker", "Iker", "iker@example.com", List.of(
                publicProject("short-cache-ttl", "Short cache TTL", "Cached items expire while the load runs.",
                        cacheAside(5)
                                .load("REPEATED_READ", "catalogue-api",
                                        Map.of("requestsPerSecond", 10, "virtualUsers", 5))
                                .scenario("Five seconds", "Misses come back every time an item expires.")),
                publicProject("worker-retries", "Worker retries", "Tasks that fail are tried again.",
                        taskQueue(Map.of("failurePercent", 30, "maxAttempts", 3))
                                .load("TASK_PRODUCER", "tasks-api")
                                .scenario("Three attempts", "Tasks that fail three times go to the failed queue.")),
                publicProject("balanced-gateway", "Balanced gateway", "A gateway in front of a load balancer.",
                        new Graph()
                                .http("gateway", "DOWNSTREAM_HTTP", 0, 0)
                                .loadBalancer("balancer", "ROUND_ROBIN", 1, 0)
                                .http("orders-api-1", "STATELESS", 2, 0)
                                .http("orders-api-2", "STATELESS", 2, 1)
                                .connect("gateway", "downstream", "balancer")
                                .connect("balancer", "backends", "orders-api-1")
                                .connect("balancer", "backends", "orders-api-2")
                                .load("CONSTANT_HTTP", "gateway", Map.of("requestsPerSecond", 10, "virtualUsers", 5))
                                .scenario("Gateway and two services", "Each request crosses three components.")),
                publicProject("results-in-redis", "Results in Redis", "A Worker that stores its results in Redis.",
                        taskQueue(Map.of())
                                .redis("results-cache", 3, 0)
                                .connect("worker", "result", "results-cache")
                                .load("TASK_PRODUCER", "tasks-api")
                                .scenario("Fast results", "The same queue without a relational database.")),
                privateProject("concurrency-limit", "Concurrency limit", "A service that rejects what it cannot serve.",
                        new Graph()
                                .http("limited-api", "STATELESS", 0, 0,
                                        Map.of("maxConcurrentRequests", 2, "responseDelayMs", 1000))
                                .load("CONSTANT_HTTP", "limited-api",
                                        Map.of("requestsPerSecond", 10, "virtualUsers", 20))
                                .scenario("Two at a time", "Most requests get a 503 at once."))));
    }

    private Graph cacheAside(int ttlSeconds) {
        return new Graph()
                .http("catalogue-api", "CACHE_ASIDE", 0, 0, Map.of("cacheTtlSeconds", ttlSeconds))
                .redis("cache", 1, 0)
                .postgresql("catalogue-db", 1, 1)
                .connect("catalogue-api", "cache", "cache")
                .connect("catalogue-api", "database", "catalogue-db");
    }

    private Graph taskQueue(Map<String, Integer> worker) {
        return new Graph()
                .http("tasks-api", "QUEUE_PRODUCER", 0, 0)
                .rabbitmq("tasks-queue", 1, 0)
                .worker("worker", 2, 0, worker)
                .connect("tasks-api", "queue", "tasks-queue")
                .connect("worker", "queue", "tasks-queue");
    }

    private ScenarioDraft loadLab(String name, String description, Map<String, Integer> service,
            Map<String, Integer> load) {
        return new Graph()
                .http("api", "STATELESS", 0, 0, service)
                .load("CONSTANT_HTTP", "api", load)
                .scenario(name, description);
    }

    private static ExampleProject publicProject(String key, String name, String description,
            ScenarioDraft... scenarios) {
        return new ExampleProject(key,
                new ProjectDraft(name, description, ProjectVisibility.PUBLIC, List.of(scenarios)));
    }

    private static ExampleProject privateProject(String key, String name, String description,
            ScenarioDraft... scenarios) {
        return new ExampleProject(key,
                new ProjectDraft(name, description, ProjectVisibility.PRIVATE, List.of(scenarios)));
    }

    private static Map<String, Integer> withDefaults(List<ParameterContract> parameters,
            Map<String, Integer> changes) {
        Map<String, Integer> values = new LinkedHashMap<>();
        parameters.forEach(parameter -> values.put(parameter.name(), parameter.defaultValue()));
        values.putAll(changes);
        return values;
    }

    // Builds one graph on a grid, naming each component instead of handling its key.
    private final class Graph {

        private final Map<String, ComponentDraft> components = new LinkedHashMap<>();
        private final List<Connection> connections = new ArrayList<>();
        private Workload workload;

        Graph http(String name, String profile, int column, int row) {
            return http(name, profile, column, row, Map.of());
        }

        Graph http(String name, String profile, int column, int row, Map<String, Integer> changes) {
            return add(ComponentType.HTTP_SERVICE, "http-service", name, profile, column, row, changes);
        }

        Graph loadBalancer(String name, String profile, int column, int row) {
            return add(ComponentType.LOAD_BALANCER, "load-balancer", name, profile, column, row, Map.of());
        }

        Graph worker(String name, int column, int row, Map<String, Integer> changes) {
            return add(ComponentType.WORKER, "worker", name, "CONSUMER", column, row, changes);
        }

        Graph rabbitmq(String name, int column, int row) {
            return add(ComponentType.RABBITMQ, "rabbitmq", name, "DEFAULT", column, row, Map.of());
        }

        Graph redis(String name, int column, int row) {
            return add(ComponentType.REDIS, "redis", name, "DEFAULT", column, row, Map.of());
        }

        Graph postgresql(String name, int column, int row) {
            return postgresql(name, column, row, Map.of());
        }

        Graph postgresql(String name, int column, int row, Map<String, Integer> changes) {
            return add(ComponentType.POSTGRESQL, "postgresql", name, "DEFAULT", column, row, changes);
        }

        private Graph add(ComponentType type, String templateKey, String name, String profile, int column, int row,
                Map<String, Integer> changes) {
            List<ParameterContract> parameters = contracts.find(type).orElseThrow().profile(profile).orElseThrow()
                    .parameters();
            components.put(name, new ComponentDraft(UUID.randomUUID(), templateKey, name, column * COLUMN, row * ROW,
                    new ComponentConfiguration(profile, withDefaults(parameters, changes))));
            return this;
        }

        Graph connect(String source, String port, String target) {
            connections.add(new Connection(components.get(source).key(), port, components.get(target).key()));
            return this;
        }

        Graph load(String profile, String target) {
            return load(profile, target, Map.of());
        }

        Graph load(String profile, String target, Map<String, Integer> changes) {
            List<ParameterContract> parameters = contracts.workload(profile).orElseThrow().parameters();
            workload = new Workload(components.get(target).key(), profile, withDefaults(parameters, changes), SEED);
            return this;
        }

        ScenarioDraft scenario(String name, String description) {
            return new ScenarioDraft(name, description, List.copyOf(components.values()), List.copyOf(connections),
                    workload);
        }
    }
}
