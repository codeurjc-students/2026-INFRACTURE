package es.codeurjc.infracture.execution.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalStateException;

import es.codeurjc.infracture.catalog.domain.ComponentConfiguration;
import es.codeurjc.infracture.catalog.domain.ComponentTemplate;
import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.execution.domain.Execution;
import es.codeurjc.infracture.execution.domain.ExecutionPlan;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Node;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Proxy;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Route;
import java.net.URI;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.project.domain.ComponentDraft;
import es.codeurjc.infracture.project.domain.Connection;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.Scenario;
import es.codeurjc.infracture.project.domain.Workload;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.skyscreamer.jsonassert.JSONAssert;
import org.skyscreamer.jsonassert.JSONCompareMode;
import org.springframework.test.util.ReflectionTestUtils;
import tools.jackson.databind.json.JsonMapper;

class PlanCompilerTests {

    private static final UUID ORDERS = UUID.fromString("3f0c8a1e-5b7d-4c2a-9f1e-2d6b8a4c7e10");
    static final UUID STOCK = UUID.fromString("5a1d2c3b-4e5f-4a6b-8c7d-9e0f1a2b3c4d");
    static final UUID DATABASE = UUID.fromString("7c2e4a6b-8d0f-4b1c-9e3a-5f7b9d1c3e5a");
    static final UUID CACHE = UUID.fromString("9d8c7b6a-5e4f-4a3b-9c2d-1e0f9a8b7c6d");
    static final UUID BROKER = UUID.fromString("0b9c8d7e-6f5a-4b3c-8d2e-1f0a9b8c7d6e");
    static final UUID WORKER = UUID.fromString("4c5d6e7f-8a9b-4c0d-9e1f-2a3b4c5d6e7f");
    static final UUID GATEWAY = UUID.fromString("1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d");
    static final UUID EDGE = UUID.fromString("2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e");
    static final String POSTGRESQL_IMAGE = "postgres:18.7-alpine";
    static final String REDIS_IMAGE = "redis:8-alpine";
    static final String RABBITMQ_IMAGE = "rabbitmq:4-management-alpine";
    static final String LOAD_BALANCER_IMAGE = "infracture/load-balancer:0.1.0";
    static final String LOAD_IMAGE = "infracture/load-generator:0.1.0";
    static final Workload LOAD = new Workload(ORDERS, "CONSTANT_HTTP",
            Map.of("requestsPerSecond", 10, "virtualUsers", 5, "durationSeconds", 60), 42);

    private final PlanCompiler compiler = new PlanCompiler(List.of(new HttpServiceDriver("infracture/demo-app:0.1.0"),
            new WorkerDriver("infracture/demo-app:0.1.0"),
            new PostgresqlDriver(POSTGRESQL_IMAGE), new RedisDriver(REDIS_IMAGE),
            new RabbitmqDriver(RABBITMQ_IMAGE), new LoadBalancerDriver(LOAD_BALANCER_IMAGE)), "local", LOAD_IMAGE);

    // Reference file: given this snapshot, exactly this plan.
    @Test
    void compilesAStatelessServiceIntoTheReferencePlan() throws Exception {
        ExecutionPlan plan = compiler.compile(execution(12L));

        JSONAssert.assertEquals(reference("execution/stateless-plan.json"),
                JsonMapper.builder().build().writeValueAsString(plan), JSONCompareMode.STRICT);
    }

    // The load only reaches the plan as numbers and the proxied target URL; k6 chooses its fixed script (ADR 0012).
    @Test
    void addsTheLoadAsAK6ServiceRoutedThroughTheConnectionProxy() {
        ExecutionPlan plan = compiler.compile(execution(12L, LOAD));

        assertThat(plan.load()).isNotNull();
        assertThat(plan.load().target()).isEqualTo(ORDERS);
        assertThat(plan.load().limits()).isEqualTo(PlanCompiler.LOAD_LIMITS);
        assertThat(plan.load().environment())
                .containsEntry("WORKLOAD_PROFILE", "CONSTANT_HTTP")
                .containsEntry("TARGET_URL", "http://p-" + ORDERS + ":20000/")
                .containsEntry("REQUESTS_PER_SECOND", "10")
                .containsEntry("VIRTUAL_USERS", "5")
                .containsEntry("DURATION_SECONDS", "60")
                .containsEntry("RANDOM_SEED", "42");
        assertThat(plan.proxy()).isEqualTo(new Proxy(
                PlanCompiler.DEFAULT_PROXY_IMAGE,
                "proxy-12",
                PlanCompiler.PROXY_API_PORT,
                PlanCompiler.PROXY_USER,
                PlanCompiler.PROXY_LIMITS,
                List.of(new Route("workload:" + ORDERS, "p-" + ORDERS, 20000, "c-" + ORDERS + ".:8080"))));
        // Evidence and counters keep the direct node host so observability bypasses the proxy.
        assertThat(plan.node(ORDERS).evidence()).isEqualTo(URI.create("http://c-" + ORDERS + ":8080/"));
        assertThat(plan.node(ORDERS).counters().endpoint())
                .isEqualTo(URI.create("http://c-" + ORDERS + ":8080/metrics"));
    }

    @Test
    void compilesRepeatedReadLoadWithDatasetSizeAndSeed() {
        Workload repeatedRead = new Workload(ORDERS, "REPEATED_READ",
                Map.of("requestsPerSecond", 10, "virtualUsers", 4, "durationSeconds", 30, "datasetSize", 15), 42);

        ExecutionPlan plan = compiler.compile(execution(12L, repeatedRead));

        assertThat(plan.load()).isNotNull();
        assertThat(plan.load().target()).isEqualTo(ORDERS);
        assertThat(plan.load().environment())
                .containsEntry("WORKLOAD_PROFILE", "REPEATED_READ")
                .containsEntry("TARGET_URL", "http://p-" + ORDERS + ":20000/")
                .containsEntry("REQUESTS_PER_SECOND", "10")
                .containsEntry("VIRTUAL_USERS", "4")
                .containsEntry("DURATION_SECONDS", "30")
                .containsEntry("DATASET_SIZE", "15")
                .containsEntry("RANDOM_SEED", "42");
        assertThat(plan.proxy().routes()).containsExactly(
                new Route("workload:" + ORDERS, "p-" + ORDERS, 20000, "c-" + ORDERS + ".:8080"));
    }

    @Test
    void compilesServicesThatShareATemporaryPostgresqlThroughDistinctProxyPortsAndOneTargetAlias() {
        ExecutionPlan plan = compiler.compile(databaseExecution(12L));

        assertThat(plan.nodes()).extracting(Node::key).containsExactly(ORDERS, STOCK, DATABASE);
        assertThat(plan.node(ORDERS).wiring().environment())
                .containsEntry("DATABASE_URL", "postgresql://p-" + DATABASE + ":20000/app")
                .containsEntry("DATABASE_USER", "app");
        assertThat(plan.node(STOCK).wiring().environment())
                .containsEntry("DATABASE_URL", "postgresql://p-" + DATABASE + ":20001/app")
                .containsEntry("DATABASE_USER", "app");
        assertThat(plan.node(ORDERS).wiring().dependencies()).containsExactly(DATABASE);
        assertThat(plan.node(STOCK).wiring().dependencies()).containsExactly(DATABASE);
        assertThat(plan.proxy().host()).isEqualTo("proxy-12");
        assertThat(plan.proxy().routes()).containsExactly(
                new Route(ORDERS + ":database:" + DATABASE, "p-" + DATABASE, 20000, "c-" + DATABASE + ".:5432"),
                new Route(STOCK + ":database:" + DATABASE, "p-" + DATABASE, 20001, "c-" + DATABASE + ".:5432"));
    }

    @Test
    void compilesDownstreamHttpServicesSharingATargetThroughDistinctProxyPorts() {
        ExecutionPlan plan = compiler.compile(downstreamExecution(12L));

        assertThat(plan.nodes()).extracting(Node::key).containsExactly(GATEWAY, EDGE, ORDERS);
        assertThat(plan.node(GATEWAY).wiring().environment())
                .containsEntry("DOWNSTREAM_URL", "http://p-" + ORDERS + ":20000/")
                .containsEntry("DOWNSTREAM_NAME", "orders-api")
                .containsEntry("DOWNSTREAM_KEY", ORDERS.toString());
        assertThat(plan.node(EDGE).wiring().environment())
                .containsEntry("DOWNSTREAM_URL", "http://p-" + ORDERS + ":20001/");
        assertThat(plan.proxy().routes()).containsExactly(
                new Route(GATEWAY + ":downstream:" + ORDERS, "p-" + ORDERS, 20000, "c-" + ORDERS + ".:8080"),
                new Route(EDGE + ":downstream:" + ORDERS, "p-" + ORDERS, 20001, "c-" + ORDERS + ".:8080"));
    }

    @Test
    void refusesANodeTypeWithoutADriver() {
        PlanCompiler withoutDrivers = new PlanCompiler(List.of(), "local", LOAD_IMAGE);

        assertThatIllegalStateException().isThrownBy(() -> withoutDrivers.compile(execution(12L)))
                .withMessage("No driver runs HTTP_SERVICE STATELESS");
    }

    @Test
    void compilesCacheAsideServicesSharingRedisAndPostgresql() {
        ExecutionPlan plan = compiler.compile(cacheAsideExecution(12L));

        assertThat(plan.nodes()).extracting(ExecutionPlan.Node::key).containsExactly(ORDERS, STOCK, CACHE, DATABASE);
        ExecutionPlan.Node orders = plan.node(ORDERS);
        assertThat(orders.wiring().dependencies()).containsExactlyInAnyOrder(CACHE, DATABASE);
        assertThat(orders.wiring().environment())
                .containsEntry("APP_MODE", "CACHE_ASIDE")
                .containsEntry("DATABASE_URL", "postgresql://p-" + DATABASE + ":20001/app")
                .containsEntry("DATABASE_USER", "app")
                .containsEntry("CACHE_URL", "redis://p-" + CACHE + ":20000")
                .containsEntry("CACHE_TTL_SECONDS", "60");
        assertThat(plan.node(STOCK).wiring().environment())
                .containsEntry("CACHE_URL", "redis://p-" + CACHE + ":20002")
                .containsEntry("DATABASE_URL", "postgresql://p-" + DATABASE + ":20003/app");
        assertThat(plan.proxy().routes()).containsExactly(
                new Route(ORDERS + ":cache:" + CACHE, "p-" + CACHE, 20000, "c-" + CACHE + ".:6379"),
                new Route(ORDERS + ":database:" + DATABASE, "p-" + DATABASE, 20001, "c-" + DATABASE + ".:5432"),
                new Route(STOCK + ":cache:" + CACHE, "p-" + CACHE, 20002, "c-" + CACHE + ".:6379"),
                new Route(STOCK + ":database:" + DATABASE, "p-" + DATABASE, 20003, "c-" + DATABASE + ".:5432"));
        assertThat(orders.wiring().secrets())
                .containsEntry("DATABASE_PASSWORD", DATABASE)
                .containsEntry("CACHE_PASSWORD", CACHE);
        assertThat(orders.counters().series())
                .containsEntry("requests", ExecutionPlan.MetricSeries.counter("infracture_requests_total"))
                .containsEntry("errors", ExecutionPlan.MetricSeries.counter("infracture_request_errors_total"))
                .containsEntry("requests_rejected",
                        ExecutionPlan.MetricSeries.counter("infracture_requests_rejected_total"))
                .containsEntry("cache_hits", ExecutionPlan.MetricSeries.counter("infracture_cache_hits_total"))
                .containsEntry("cache_misses", ExecutionPlan.MetricSeries.counter("infracture_cache_misses_total"))
                .containsEntry("cache_errors", ExecutionPlan.MetricSeries.counter("infracture_cache_errors_total"))
                .containsEntry("database_queries",
                        ExecutionPlan.MetricSeries.counter("infracture_database_queries_total"));

        ExecutionPlan.Node redis = plan.node(CACHE);
        assertThat(redis.container().image()).isEqualTo(REDIS_IMAGE);
        assertThat(redis.container().user()).isEqualTo(new ExecutionPlan.RunAs(999, 1000));
        assertThat(redis.container().storage()).isEmpty();
        assertThat(redis.wiring().secrets()).containsExactlyEntriesOf(Map.of("REDISCLI_AUTH", CACHE));
        assertThat(redis.counters()).isNull();
        assertThat(redis.evidence()).isNull();
        assertThat(redis.limits()).isEqualTo(RedisDriver.LIMITS);
        assertThat(orders.limits()).isEqualTo(ComponentDriver.DEFAULT_LIMITS);
    }

    @Test
    void compilesQueueProducerWithRabbitmqDependenciesSecretsAndGaugeMetadata() {
        ExecutionPlan plan = compiler.compile(queueProducerExecution(12L));

        assertThat(plan.nodes()).extracting(ExecutionPlan.Node::key).containsExactly(ORDERS, BROKER);
        ExecutionPlan.Node producer = plan.node(ORDERS);
        assertThat(producer.wiring().dependencies()).containsExactly(BROKER);
        assertThat(producer.wiring().environment())
                .containsEntry("APP_MODE", "QUEUE_PRODUCER")
                .containsEntry("QUEUE_URL", "amqp://p-" + BROKER + ":20000")
                .containsEntry("QUEUE_USER", "app");
        assertThat(producer.wiring().secrets()).containsExactlyEntriesOf(Map.of("QUEUE_PASSWORD", BROKER));
        assertThat(producer.counters().series())
                .containsEntry("requests", ExecutionPlan.MetricSeries.counter("infracture_requests_total"))
                .containsEntry("errors", ExecutionPlan.MetricSeries.counter("infracture_request_errors_total"))
                .containsEntry("tasks_published",
                        ExecutionPlan.MetricSeries.counter("infracture_tasks_published_total", "tasks"))
                .containsEntry("tasks_publish_failed",
                        ExecutionPlan.MetricSeries.counter("infracture_tasks_publish_failed_total", "tasks"));

        ExecutionPlan.Node broker = plan.node(BROKER);
        assertThat(broker.container().image()).isEqualTo(RABBITMQ_IMAGE);
        assertThat(broker.container().user()).isEqualTo(new ExecutionPlan.RunAs(100, 101));
        assertThat(broker.container().storage())
                .containsExactly(ExecutionPlan.Storage.persistent("/var/lib/rabbitmq"));
        assertThat(broker.wiring().secrets()).containsExactlyEntriesOf(Map.of("RABBITMQ_DEFAULT_PASS", BROKER));
        assertThat(broker.evidence()).isNull();
        assertThat(broker.counters().endpoint())
                .isEqualTo(java.net.URI.create("http://c-" + BROKER + ":15692/metrics"));
        assertThat(broker.counters().series())
                .containsEntry("messages_ready",
                        ExecutionPlan.MetricSeries.gauge("rabbitmq_queue_messages_ready", "messages"))
                .containsEntry("messages_unacked",
                        ExecutionPlan.MetricSeries.gauge("rabbitmq_queue_messages_unacked", "messages"))
                .containsEntry("messages_published",
                        ExecutionPlan.MetricSeries.counter("rabbitmq_global_messages_routed_total", "messages"))
                .containsEntry("messages_delivered",
                        ExecutionPlan.MetricSeries.counter("rabbitmq_global_messages_delivered_total", "messages"));
    }

    @Test
    void runsOnlyTheProfilesItsDriversDeclare() {
        assertThat(compiler.runs(ComponentType.HTTP_SERVICE, "STATELESS")).isTrue();
        assertThat(compiler.runs(ComponentType.HTTP_SERVICE, "DATABASE_CRUD")).isTrue();
        assertThat(compiler.runs(ComponentType.HTTP_SERVICE, "CACHE_ASIDE")).isTrue();
        assertThat(compiler.runs(ComponentType.HTTP_SERVICE, "QUEUE_PRODUCER")).isTrue();
        assertThat(compiler.runs(ComponentType.HTTP_SERVICE, "DOWNSTREAM_HTTP")).isTrue();
        assertThat(compiler.runs(ComponentType.POSTGRESQL, "DEFAULT")).isTrue();
        assertThat(compiler.runs(ComponentType.REDIS, "DEFAULT")).isTrue();
        assertThat(compiler.runs(ComponentType.RABBITMQ, "DEFAULT")).isTrue();
        assertThat(compiler.runs(ComponentType.WORKER, "CONSUMER")).isTrue();
        assertThat(compiler.runs(ComponentType.WORKER, "UNKNOWN")).isFalse();
        assertThat(compiler.runsPort(ComponentType.WORKER, "queue")).isTrue();
        assertThat(compiler.runsPort(ComponentType.WORKER, "result")).isTrue();
    }

    @Test
    void compilesWorkerConsumerWithRabbitmqDependencySecretsAndCounters() {
        ExecutionPlan plan = compiler.compile(workerExecution(12L, null, null));

        assertThat(plan.nodes()).extracting(ExecutionPlan.Node::key).containsExactly(ORDERS, BROKER, WORKER);
        ExecutionPlan.Node worker = plan.node(WORKER);
        assertThat(worker.container().image()).isEqualTo("infracture/demo-app:0.1.0");
        assertThat(worker.wiring().dependencies()).containsExactly(BROKER);
        assertThat(worker.wiring().environment())
                .containsEntry("APP_ROLE", "worker")
                .containsEntry("APP_MODE", "CONSUMER")
                .containsEntry("COMPONENT_NAME", "tasks-worker")
                .containsEntry("PROCESSING_MS", "250")
                .containsEntry("CONCURRENCY", "1")
                .containsEntry("FAILURE_PERCENT", "25")
                .containsEntry("MAX_ATTEMPTS", "4")
                .containsEntry("QUEUE_URL", "amqp://p-" + BROKER + ":20001")
                .containsEntry("QUEUE_USER", "app");
        assertThat(worker.wiring().secrets()).containsExactlyEntriesOf(Map.of("QUEUE_PASSWORD", BROKER));
        assertThat(worker.health()).isEqualTo(new ExecutionPlan.HttpProbe(8080, "/health", 2, 2, 15, 60));
        assertThat(worker.evidence()).isNull();
        assertThat(worker.counters().endpoint())
                .isEqualTo(java.net.URI.create("http://c-" + WORKER + ":8080/metrics"));
        assertThat(worker.counters().series())
                .containsExactly(
                        Map.entry("tasks_completed",
                                ExecutionPlan.MetricSeries.counter("infracture_worker_tasks_completed_total", "tasks")),
                        Map.entry("tasks_retried",
                                ExecutionPlan.MetricSeries.counter("infracture_worker_tasks_retried_total", "tasks")),
                        Map.entry("tasks_failed",
                                ExecutionPlan.MetricSeries.counter("infracture_worker_tasks_failed_total", "tasks")),
                        Map.entry("processing_time_avg_ms",
                                ExecutionPlan.MetricSeries.gauge("infracture_worker_processing_time_avg_ms", "ms")));
    }

    @Test
    void compilesWorkerConsumerWithPostgresqlResultStoreAndResultCounters() {
        ExecutionPlan plan = compiler.compile(workerExecution(12L, ComponentType.POSTGRESQL, null));

        assertThat(plan.nodes()).extracting(ExecutionPlan.Node::key).containsExactly(ORDERS, BROKER, WORKER, DATABASE);
        ExecutionPlan.Node worker = plan.node(WORKER);
        assertThat(worker.wiring().dependencies()).containsExactlyInAnyOrder(BROKER, DATABASE);
        assertThat(worker.wiring().environment())
                .containsEntry("QUEUE_URL", "amqp://p-" + BROKER + ":20001")
                .containsEntry("QUEUE_USER", "app")
                .containsEntry("RESULT_URL", "postgresql://p-" + DATABASE + ":20002/app")
                .containsEntry("RESULT_USER", "app")
                .doesNotContainKeys("RESULT_TTL_SECONDS", "DATABASE_URL", "CACHE_URL", "RESULT_PASSWORD");
        assertThat(worker.wiring().secrets())
                .containsExactlyInAnyOrderEntriesOf(Map.of("QUEUE_PASSWORD", BROKER, "RESULT_PASSWORD", DATABASE));
        assertThat(worker.counters().series())
                .containsExactly(
                        Map.entry("tasks_completed",
                                ExecutionPlan.MetricSeries.counter("infracture_worker_tasks_completed_total", "tasks")),
                        Map.entry("tasks_retried",
                                ExecutionPlan.MetricSeries.counter("infracture_worker_tasks_retried_total", "tasks")),
                        Map.entry("tasks_failed",
                                ExecutionPlan.MetricSeries.counter("infracture_worker_tasks_failed_total", "tasks")),
                        Map.entry("results_written",
                                ExecutionPlan.MetricSeries.counter("infracture_worker_results_written_total",
                                        "results")),
                        Map.entry("results_write_failed",
                                ExecutionPlan.MetricSeries.counter("infracture_worker_results_write_failed_total",
                                        "results")),
                        Map.entry("processing_time_avg_ms",
                                ExecutionPlan.MetricSeries.gauge("infracture_worker_processing_time_avg_ms", "ms")));
    }

    @Test
    void compilesWorkerConsumerWithRedisResultStoreTtlAndResultCounters() {
        ExecutionPlan plan = compiler.compile(workerExecution(12L, ComponentType.REDIS, null));

        assertThat(plan.nodes()).extracting(ExecutionPlan.Node::key).containsExactly(ORDERS, BROKER, WORKER, CACHE);
        ExecutionPlan.Node worker = plan.node(WORKER);
        assertThat(worker.wiring().dependencies()).containsExactlyInAnyOrder(BROKER, CACHE);
        assertThat(worker.wiring().environment())
                .containsEntry("QUEUE_URL", "amqp://p-" + BROKER + ":20001")
                .containsEntry("QUEUE_USER", "app")
                .containsEntry("RESULT_URL", "redis://p-" + CACHE + ":20002")
                .containsEntry("RESULT_TTL_SECONDS", "1800")
                .doesNotContainKeys("RESULT_USER", "DATABASE_URL", "CACHE_URL", "RESULT_PASSWORD");
        assertThat(worker.wiring().secrets())
                .containsExactlyInAnyOrderEntriesOf(Map.of("QUEUE_PASSWORD", BROKER, "RESULT_PASSWORD", CACHE));
        assertThat(worker.counters().series())
                .containsKey("results_written")
                .containsKey("results_write_failed");
    }

    @Test
    void compilesSharedPostgresqlAndRedisBetweenHttpServiceAndWorkerWithoutDuplicatingNodes() {
        ExecutionPlan plan = compiler.compile(sharedStoreExecution(12L));

        assertThat(plan.nodes()).extracting(ExecutionPlan.Node::key)
                .containsExactly(ORDERS, STOCK, BROKER, WORKER, DATABASE, CACHE);
        ExecutionPlan.Node api = plan.node(ORDERS);
        ExecutionPlan.Node worker = plan.node(WORKER);
        assertThat(api.wiring().secrets()).containsEntry("DATABASE_PASSWORD", DATABASE).containsEntry("CACHE_PASSWORD",
                CACHE);
        assertThat(worker.wiring().secrets()).containsEntry("RESULT_PASSWORD", DATABASE);
        assertThat(worker.wiring().dependencies()).containsExactlyInAnyOrder(BROKER, DATABASE);
        assertThat(plan.node(DATABASE).wiring().secrets()).containsEntry("POSTGRES_PASSWORD", DATABASE);
    }

    @Test
    void refusesWorkerLoadTargetAndUnsupportedPortInCompiler() {
        Workload loadAtWorker = new Workload(WORKER, "CONSTANT_HTTP",
                Map.of("requestsPerSecond", 5, "virtualUsers", 2, "durationSeconds", 30), 42);
        assertThatIllegalStateException().isThrownBy(() -> compiler.compile(workerExecution(12L, null, loadAtWorker)))
                .withMessage("WORKER does not accept HTTP load");

        ComponentDriver queueOnlyWorker = new ComponentDriver() {
            @Override
            public ComponentType type() {
                return ComponentType.WORKER;
            }

            @Override
            public java.util.Set<String> profiles() {
                return java.util.Set.of("CONSUMER");
            }

            @Override
            public java.util.Set<String> ports() {
                return java.util.Set.of("queue");
            }

            @Override
            public Service service(es.codeurjc.infracture.execution.domain.ExecutedComponent component,
                    Map<String, List<Dependency>> dependencies) {
                return new Service(new ExecutionPlan.Container("infracture/demo-app:0.1.0", null, null, List.of()),
                        Map.of(), Map.of(), new ExecutionPlan.HttpProbe(8080, "/health", 2, 2, 15, 60));
            }
        };
        PlanCompiler restricted = new PlanCompiler(List.of(new HttpServiceDriver("infracture/demo-app:0.1.0"),
                queueOnlyWorker, new PostgresqlDriver(POSTGRESQL_IMAGE), new RabbitmqDriver(RABBITMQ_IMAGE)), "local",
                LOAD_IMAGE);
        assertThatIllegalStateException()
                .isThrownBy(() -> restricted.compile(workerExecution(12L, ComponentType.POSTGRESQL, null)))
                .withMessage("Driver for WORKER does not support port result");
    }

    @Test
    void compilesALoadBalancerWithDeterministicallyOrderedBackendsAndPerBackendCounters() {
        User owner = new User("alice", "hash", "alice@example.com", "Alice", UserRole.USER);
        Scenario scenario = new Scenario(new Project(owner, "LB", null), "Balanced", null);
        Map<String, ComponentTemplate> templates = Map.of(
                "load-balancer", new ComponentTemplate("load-balancer", "Load Balancer", ComponentType.LOAD_BALANCER,
                        true, new ComponentConfiguration("ROUND_ROBIN",
                                Map.of("healthCheckIntervalMs", 2000, "unhealthyThreshold", 2, "healthyThreshold", 2))),
                "http-service", new ComponentTemplate("http-service", "HTTP Service", ComponentType.HTTP_SERVICE,
                        true, new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0))));
        // Connect ORDERS (3f...) before GATEWAY (1a...) so deterministic sorting by UUID key puts GATEWAY first.
        Workload load = new Workload(EDGE, "CONSTANT_HTTP",
                Map.of("requestsPerSecond", 5, "virtualUsers", 2, "durationSeconds", 30), 7);
        scenario.replaceGraph(1, List.of(
                new ComponentDraft(EDGE, "load-balancer", "edge-lb", 0, 0,
                        new ComponentConfiguration("LEAST_CONNECTIONS",
                                Map.of("healthCheckIntervalMs", 1000, "unhealthyThreshold", 3, "healthyThreshold", 2))),
                new ComponentDraft(ORDERS, "http-service", "api-2", 0, 0,
                        new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0))),
                new ComponentDraft(GATEWAY, "http-service", "api-1", 0, 0,
                        new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0)))),
                List.of(new Connection(EDGE, "backends", ORDERS), new Connection(EDGE, "backends", GATEWAY)),
                load, templates);
        Execution execution = new Execution(scenario,
                Map.of(ComponentType.LOAD_BALANCER, 1, ComponentType.HTTP_SERVICE, 1), 1);
        ReflectionTestUtils.setField(execution, "id", 12L);

        ExecutionPlan plan = compiler.compile(execution);

        assertThat(compiler.runs(ComponentType.LOAD_BALANCER, "ROUND_ROBIN")).isTrue();
        assertThat(compiler.runs(ComponentType.LOAD_BALANCER, "LEAST_CONNECTIONS")).isTrue();
        assertThat(compiler.runsPort(ComponentType.LOAD_BALANCER, "backends")).isTrue();

        Node lb = plan.node(EDGE);
        assertThat(lb.container().image()).isEqualTo(LOAD_BALANCER_IMAGE);
        assertThat(lb.wiring().dependencies()).containsExactly(GATEWAY, ORDERS);
        String config = lb.wiring().environment().get("HAPROXY_CONFIG");
        assertThat(config)
                .contains("balance leastconn")
                .contains("option http-buffer-request")
                .contains("retry-on conn-failure empty-response")
                .contains("check inter 1000ms fall 3 rise 2")
                .contains("server c-" + GATEWAY + " p-" + GATEWAY + ":20000")
                .contains("server c-" + ORDERS + " p-" + ORDERS + ":20001");
        assertThat(config.indexOf("server c-" + GATEWAY)).isLessThan(config.indexOf("server c-" + ORDERS));
        assertThat(lb.evidence()).isEqualTo(URI.create("http://c-" + EDGE + ":8080/"));
        assertThat(lb.limits()).isEqualTo(LoadBalancerDriver.LIMITS);
        assertThat(plan.load().limits()).isEqualTo(PlanCompiler.LOAD_LIMITS);
        assertThat(lb.counters().endpoint())
                .isEqualTo(URI.create("http://c-" + EDGE + ":8404/metrics?scope=backend&scope=server"));
        assertThat(lb.counters().series()).containsKeys(
                "requests", "active_backends",
                "backend:" + GATEWAY + ":requests", "backend:" + GATEWAY + ":up",
                "backend:" + ORDERS + ":requests", "backend:" + ORDERS + ":up");
        assertThat(plan.load().target()).isEqualTo(EDGE);
        assertThat(plan.load().environment()).containsEntry("TARGET_URL", "http://p-" + EDGE + ":20002/");
        assertThat(plan.proxy().routes()).containsExactly(
                new Route(EDGE + ":backends:" + GATEWAY, "p-" + GATEWAY, 20000, "c-" + GATEWAY + ".:8080"),
                new Route(EDGE + ":backends:" + ORDERS, "p-" + ORDERS, 20001, "c-" + ORDERS + ".:8080"),
                new Route("workload:" + EDGE, "p-" + EDGE, 20002, "c-" + EDGE + ".:8080"));
    }

    @Test
    void declaresTheCompleteDocumentedEvidenceMatrixAcrossAllSixTypesAndProfiles() {
        assertThat(compiler.compile(execution(12L)).node(ORDERS).counters().series().keySet())
                .containsExactly("requests", "errors", "requests_rejected");
        assertThat(compiler.compile(databaseExecution(12L)).node(ORDERS).counters().series().keySet())
                .containsExactly("requests", "errors", "requests_rejected", "database_queries");
        assertThat(compiler.compile(databaseExecution(12L)).node(DATABASE).counters()).isNull();
        assertThat(compiler.compile(cacheAsideExecution(12L)).node(ORDERS).counters().series().keySet())
                .containsExactly("requests", "errors", "requests_rejected", "cache_hits", "cache_misses",
                        "cache_errors", "database_queries");
        assertThat(compiler.compile(cacheAsideExecution(12L)).node(CACHE).counters()).isNull();
        assertThat(compiler.compile(queueProducerExecution(12L)).node(ORDERS).counters().series().keySet())
                .containsExactly("requests", "errors", "requests_rejected", "tasks_published", "tasks_publish_failed");
        assertThat(compiler.compile(queueProducerExecution(12L)).node(BROKER).counters().series().keySet())
                .containsExactly("messages_ready", "messages_unacked", "messages_published", "messages_delivered");
        assertThat(compiler.compile(downstreamExecution(12L)).node(GATEWAY).counters().series().keySet())
                .containsExactly("requests", "errors", "requests_rejected", "downstream_calls",
                        "downstream_failures", "downstream_timeouts");
        assertThat(compiler.compile(workerExecution(12L, null, null)).node(WORKER).counters().series().keySet())
                .containsExactly("tasks_completed", "tasks_retried", "tasks_failed", "processing_time_avg_ms");
        assertThat(compiler.compile(workerExecution(12L, ComponentType.POSTGRESQL, null)).node(WORKER).counters()
                .series().keySet())
                .containsExactly("tasks_completed", "tasks_retried", "tasks_failed", "results_written",
                        "results_write_failed", "processing_time_avg_ms");
        assertThat(compiler.compile(workerExecution(12L, ComponentType.REDIS, null)).node(WORKER).counters()
                .series().keySet())
                .containsExactly("tasks_completed", "tasks_retried", "tasks_failed", "results_written",
                        "results_write_failed", "processing_time_avg_ms");
    }

    @Test
    void propagatesPostgresqlQueryDelayAndNewHttpWorkerParametersIntoContainerEnvironments() {
        Map<String, ComponentTemplate> templates = Map.of(
                "http-service", new ComponentTemplate("http-service", "HTTP Service", ComponentType.HTTP_SERVICE, true,
                        new ComponentConfiguration("STATELESS", Map.of())),
                "worker", new ComponentTemplate("worker", "Worker", ComponentType.WORKER, true,
                        new ComponentConfiguration("CONSUMER", Map.of())),
                "postgresql", new ComponentTemplate("postgresql", "PostgreSQL", ComponentType.POSTGRESQL, true,
                        new ComponentConfiguration("DEFAULT", Map.of())),
                "redis", new ComponentTemplate("redis", "Redis", ComponentType.REDIS, true,
                        new ComponentConfiguration("DEFAULT", Map.of())),
                "rabbitmq", new ComponentTemplate("rabbitmq", "RabbitMQ", ComponentType.RABBITMQ, true,
                        new ComponentConfiguration("DEFAULT", Map.of())));
        Scenario scenario = new Scenario(new Project(
                new User("alice", "hash", "alice@example.com", "Alice", UserRole.USER), "Lab", null), "Params", null);
        scenario.replaceGraph(1, List.of(
                new ComponentDraft(GATEWAY, "http-service", "gateway", 0, 0, new ComponentConfiguration(
                        "DOWNSTREAM_HTTP", Map.of("responseDelayMs", 15, "responseJitterMs", 25,
                                "maxConcurrentRequests", 8, "errorRatePercent", 10, "downstreamTimeoutMs", 1500))),
                new ComponentDraft(ORDERS, "http-service", "orders", 0, 0, new ComponentConfiguration(
                        "CACHE_ASIDE", Map.of("responseDelayMs", 0, "responseJitterMs", 0,
                                "maxConcurrentRequests", 12, "errorRatePercent", 0, "cacheTtlSeconds", 120))),
                new ComponentDraft(WORKER, "worker", "worker", 0, 0, new ComponentConfiguration(
                        "CONSUMER", Map.of("processingMs", 50, "concurrency", 4, "failurePercent", 20,
                                "maxAttempts", 3))),
                new ComponentDraft(DATABASE, "postgresql", "db", 0, 0,
                        new ComponentConfiguration("DEFAULT", Map.of("queryDelayMs", 250))),
                new ComponentDraft(CACHE, "redis", "cache", 0, 0, new ComponentConfiguration("DEFAULT", Map.of())),
                new ComponentDraft(BROKER, "rabbitmq", "broker", 0, 0,
                        new ComponentConfiguration("DEFAULT", Map.of()))),
                List.of(
                        new Connection(GATEWAY, "downstream", ORDERS),
                        new Connection(ORDERS, "database", DATABASE),
                        new Connection(ORDERS, "cache", CACHE),
                        new Connection(WORKER, "queue", BROKER),
                        new Connection(WORKER, "result", DATABASE)),
                null, templates);
        Execution execution = new Execution(scenario, Map.of(
                ComponentType.HTTP_SERVICE, 2, ComponentType.WORKER, 3, ComponentType.POSTGRESQL, 2,
                ComponentType.REDIS, 1, ComponentType.RABBITMQ, 1), null);
        ReflectionTestUtils.setField(execution, "id", 99L);

        ExecutionPlan plan = compiler.compile(execution);

        assertThat(plan.node(GATEWAY).wiring().environment())
                .containsEntry("RESPONSE_DELAY_MS", "15")
                .containsEntry("RESPONSE_JITTER_MS", "25")
                .containsEntry("MAX_CONCURRENT_REQUESTS", "8")
                .containsEntry("ERROR_RATE_PERCENT", "10")
                .containsEntry("DOWNSTREAM_TIMEOUT_MS", "1500");
        assertThat(plan.node(ORDERS).wiring().environment())
                .containsEntry("CACHE_TTL_SECONDS", "120")
                .containsEntry("INITIAL_ITEMS", "1000")
                .containsEntry("DATABASE_QUERY_DELAY_MS", "250");
        assertThat(plan.node(WORKER).wiring().environment())
                .containsEntry("CONCURRENCY", "4")
                .containsEntry("RESULT_QUERY_DELAY_MS", "250");
    }

    @Test
    void namesTheComposeProjectAfterTheInstanceSoInstancesSharingDockerStayApart() {
        PlanCompiler tests = new PlanCompiler(List.of(), "test-1a2b3c4d", LOAD_IMAGE);

        assertThat(compiler.projectName(12L)).isEqualTo("infracture-local-exec-12");
        assertThat(tests.projectName(12L)).isEqualTo("infracture-test-1a2b3c4d-exec-12");
    }

    @Test
    void refusesAnInstanceIdThatComposeCannotUse() {
        assertThatIllegalStateException().isThrownBy(() -> new PlanCompiler(List.of(), "My Mac", LOAD_IMAGE));
        assertThatIllegalStateException().isThrownBy(() -> new PlanCompiler(List.of(), "", LOAD_IMAGE));
    }

    @Test
    void refusesTwoDriversForTheSameType() {
        HttpServiceDriver driver = new HttpServiceDriver("image");

        assertThatIllegalStateException()
                .isThrownBy(() -> new PlanCompiler(List.of(driver, driver), "local", LOAD_IMAGE));
    }

    static Execution execution(Long id) {
        return execution(id, null);
    }

    @Test
    void compilesWeightedCrudParametersIntoLoadEnvironment() {
        Workload weighted = new Workload(ORDERS, "WEIGHTED_CRUD",
                Map.of("requestsPerSecond", 10, "virtualUsers", 4, "durationSeconds", 30, "datasetSize", 10,
                        "readWeight", 60, "createWeight", 20, "updateWeight", 20),
                77);
        ExecutionPlan plan = compiler.compile(execution(12L, weighted));

        assertThat(plan.load().environment())
                .containsEntry("WORKLOAD_PROFILE", "WEIGHTED_CRUD")
                .containsEntry("REQUESTS_PER_SECOND", "10")
                .containsEntry("VIRTUAL_USERS", "4")
                .containsEntry("DURATION_SECONDS", "30")
                .containsEntry("DATASET_SIZE", "10")
                .containsEntry("READ_WEIGHT", "60")
                .containsEntry("CREATE_WEIGHT", "20")
                .containsEntry("UPDATE_WEIGHT", "20")
                .containsEntry("RANDOM_SEED", "77");
    }

    @Test
    void compilesTaskProducerLoadAimedOnlyAtQueueProducerHttpEndpoint() {
        Workload taskProducer = new Workload(ORDERS, "TASK_PRODUCER",
                Map.of("requestsPerSecond", 5, "virtualUsers", 2, "durationSeconds", 30), 42);
        ExecutionPlan plan = compiler.compile(queueProducerExecution(12L, taskProducer));

        assertThat(plan.load()).isNotNull();
        assertThat(plan.load().target()).isEqualTo(ORDERS);
        assertThat(plan.load().environment())
                .containsEntry("WORKLOAD_PROFILE", "TASK_PRODUCER")
                .containsEntry("TARGET_URL", "http://p-" + ORDERS + ":20001/")
                .containsEntry("REQUESTS_PER_SECOND", "5")
                .containsEntry("VIRTUAL_USERS", "2")
                .containsEntry("DURATION_SECONDS", "30")
                .containsEntry("RANDOM_SEED", "42")
                .doesNotContainKeys("QUEUE_URL", "QUEUE_USER", "QUEUE_PASSWORD");
    }

    static Execution execution(Long id, Workload workload) {
        ComponentTemplate http = new ComponentTemplate("http-service", "HTTP Service", ComponentType.HTTP_SERVICE,
                true, new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0)));
        Scenario scenario = new Scenario(new Project(
                new User("alice", "hash", "alice@example.com", "Alice", UserRole.USER), "Lab", null), "Run", null);
        scenario.replaceGraph(1, List.of(new ComponentDraft(ORDERS, "http-service", "orders-api", 0, 0,
                new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 50)))), List.of(), workload,
                Map.of("http-service", http));
        Execution execution = new Execution(scenario, Map.of(ComponentType.HTTP_SERVICE, 1),
                workload == null ? null : 1);
        ReflectionTestUtils.setField(execution, "id", id);
        return execution;
    }

    // orders-api and stock-api, both DATABASE_CRUD, connected to one PostgreSQL.
    static Execution databaseExecution(Long id) {
        Map<String, ComponentTemplate> templates = Map.of(
                "http-service", new ComponentTemplate("http-service", "HTTP Service", ComponentType.HTTP_SERVICE,
                        true, new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0))),
                "postgresql", new ComponentTemplate("postgresql", "PostgreSQL", ComponentType.POSTGRESQL, true,
                        new ComponentConfiguration("DEFAULT", Map.of())));
        Scenario scenario = new Scenario(new Project(
                new User("alice", "hash", "alice@example.com", "Alice", UserRole.USER), "Lab", null), "Run", null);
        scenario.replaceGraph(1, List.of(
                new ComponentDraft(ORDERS, "http-service", "orders-api", 0, 0,
                        new ComponentConfiguration("DATABASE_CRUD", Map.of("responseDelayMs", 0))),
                new ComponentDraft(STOCK, "http-service", "stock-api", 0, 0,
                        new ComponentConfiguration("DATABASE_CRUD", Map.of("responseDelayMs", 5))),
                new ComponentDraft(DATABASE, "postgresql", "orders-db", 0, 0,
                        new ComponentConfiguration("DEFAULT", Map.of()))),
                List.of(new Connection(ORDERS, "database", DATABASE), new Connection(STOCK, "database", DATABASE)),
                null, templates);
        Execution execution = new Execution(scenario,
                Map.of(ComponentType.HTTP_SERVICE, 1, ComponentType.POSTGRESQL, 1), null);
        ReflectionTestUtils.setField(execution, "id", id);
        return execution;
    }

    // gateway-api and edge-api, both DOWNSTREAM_HTTP, sharing one orders-api target without duplicating it.
    static Execution downstreamExecution(Long id) {
        ComponentTemplate http = new ComponentTemplate("http-service", "HTTP Service", ComponentType.HTTP_SERVICE,
                true, new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0)));
        Scenario scenario = new Scenario(new Project(
                new User("alice", "hash", "alice@example.com", "Alice", UserRole.USER), "Lab", null), "Run", null);
        scenario.replaceGraph(1, List.of(
                new ComponentDraft(GATEWAY, "http-service", "gateway-api", 0, 0,
                        new ComponentConfiguration("DOWNSTREAM_HTTP", Map.of("responseDelayMs", 10))),
                new ComponentDraft(EDGE, "http-service", "edge-api", 0, 0,
                        new ComponentConfiguration("DOWNSTREAM_HTTP", Map.of("responseDelayMs", 0))),
                new ComponentDraft(ORDERS, "http-service", "orders-api", 0, 0,
                        new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0)))),
                List.of(new Connection(GATEWAY, "downstream", ORDERS), new Connection(EDGE, "downstream", ORDERS)),
                null, Map.of("http-service", http));
        Execution execution = new Execution(scenario, Map.of(ComponentType.HTTP_SERVICE, 1), null);
        ReflectionTestUtils.setField(execution, "id", id);
        return execution;
    }

    // orders-api and stock-api, both CACHE_ASIDE, sharing one Redis and one PostgreSQL.
    static Execution cacheAsideExecution(Long id) {
        Map<String, ComponentTemplate> templates = Map.of(
                "http-service", new ComponentTemplate("http-service", "HTTP Service", ComponentType.HTTP_SERVICE,
                        true, new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0))),
                "redis", new ComponentTemplate("redis", "Redis", ComponentType.REDIS, true,
                        new ComponentConfiguration("DEFAULT", Map.of())),
                "postgresql", new ComponentTemplate("postgresql", "PostgreSQL", ComponentType.POSTGRESQL, true,
                        new ComponentConfiguration("DEFAULT", Map.of())));
        Scenario scenario = new Scenario(new Project(
                new User("alice", "hash", "alice@example.com", "Alice", UserRole.USER), "Lab", null), "Run", null);
        scenario.replaceGraph(1, List.of(
                new ComponentDraft(ORDERS, "http-service", "orders-api", 0, 0,
                        new ComponentConfiguration("CACHE_ASIDE", Map.of("responseDelayMs", 0))),
                new ComponentDraft(STOCK, "http-service", "stock-api", 0, 0,
                        new ComponentConfiguration("CACHE_ASIDE", Map.of("responseDelayMs", 5))),
                new ComponentDraft(CACHE, "redis", "orders-cache", 0, 0,
                        new ComponentConfiguration("DEFAULT", Map.of())),
                new ComponentDraft(DATABASE, "postgresql", "orders-db", 0, 0,
                        new ComponentConfiguration("DEFAULT", Map.of()))),
                List.of(
                        new Connection(ORDERS, "cache", CACHE),
                        new Connection(ORDERS, "database", DATABASE),
                        new Connection(STOCK, "cache", CACHE),
                        new Connection(STOCK, "database", DATABASE)),
                null, templates);
        Execution execution = new Execution(scenario, Map.of(
                ComponentType.HTTP_SERVICE, 1, ComponentType.REDIS, 1, ComponentType.POSTGRESQL, 1), null);
        ReflectionTestUtils.setField(execution, "id", id);
        return execution;
    }

    // orders-api in QUEUE_PRODUCER mode connected to one temporary RabbitMQ broker.
    static Execution queueProducerExecution(Long id) {
        return queueProducerExecution(id, null);
    }

    static Execution queueProducerExecution(Long id, Workload workload) {
        Map<String, ComponentTemplate> templates = Map.of(
                "http-service", new ComponentTemplate("http-service", "HTTP Service", ComponentType.HTTP_SERVICE,
                        true, new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0))),
                "rabbitmq", new ComponentTemplate("rabbitmq", "RabbitMQ", ComponentType.RABBITMQ, true,
                        new ComponentConfiguration("DEFAULT", Map.of())));
        Scenario scenario = new Scenario(new Project(
                new User("alice", "hash", "alice@example.com", "Alice", UserRole.USER), "Lab", null), "Run", null);
        scenario.replaceGraph(1, List.of(
                new ComponentDraft(ORDERS, "http-service", "orders-api", 0, 0,
                        new ComponentConfiguration("QUEUE_PRODUCER", Map.of("responseDelayMs", 0))),
                new ComponentDraft(BROKER, "rabbitmq", "tasks-broker", 0, 0,
                        new ComponentConfiguration("DEFAULT", Map.of()))),
                List.of(new Connection(ORDERS, "queue", BROKER)),
                workload, templates);
        Execution execution = new Execution(scenario, Map.of(
                ComponentType.HTTP_SERVICE, 1, ComponentType.RABBITMQ, 1), workload == null ? null : 1);
        ReflectionTestUtils.setField(execution, "id", id);
        return execution;
    }

    static Execution workerExecution(Long id, ComponentType resultStore, Workload workload) {
        Map<String, ComponentTemplate> templates = Map.of(
                "http-service", new ComponentTemplate("http-service", "HTTP Service", ComponentType.HTTP_SERVICE,
                        true, new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0))),
                "rabbitmq", new ComponentTemplate("rabbitmq", "RabbitMQ", ComponentType.RABBITMQ, true,
                        new ComponentConfiguration("DEFAULT", Map.of())),
                "worker", new ComponentTemplate("worker", "Worker", ComponentType.WORKER, true,
                        new ComponentConfiguration("CONSUMER",
                                Map.of("processingMs", 100, "failurePercent", 0, "maxAttempts", 3))),
                "postgresql", new ComponentTemplate("postgresql", "PostgreSQL", ComponentType.POSTGRESQL, true,
                        new ComponentConfiguration("DEFAULT", Map.of())),
                "redis", new ComponentTemplate("redis", "Redis", ComponentType.REDIS, true,
                        new ComponentConfiguration("DEFAULT", Map.of())));
        Scenario scenario = new Scenario(new Project(
                new User("alice", "hash", "alice@example.com", "Alice", UserRole.USER), "Lab", null), "Run", null);
        List<ComponentDraft> nodes = new java.util.ArrayList<>(List.of(
                new ComponentDraft(ORDERS, "http-service", "orders-api", 0, 0,
                        new ComponentConfiguration("QUEUE_PRODUCER", Map.of("responseDelayMs", 0))),
                new ComponentDraft(BROKER, "rabbitmq", "tasks-broker", 0, 0,
                        new ComponentConfiguration("DEFAULT", Map.of())),
                new ComponentDraft(WORKER, "worker", "tasks-worker", 0, 0,
                        new ComponentConfiguration("CONSUMER",
                                Map.of("processingMs", 250, "failurePercent", 25, "maxAttempts", 4)))));
        List<Connection> connections = new java.util.ArrayList<>(List.of(
                new Connection(ORDERS, "queue", BROKER),
                new Connection(WORKER, "queue", BROKER)));
        Map<ComponentType, Integer> versions = new java.util.EnumMap<>(ComponentType.class);
        versions.put(ComponentType.HTTP_SERVICE, 1);
        versions.put(ComponentType.RABBITMQ, 1);
        versions.put(ComponentType.WORKER, 2);
        if (resultStore == ComponentType.POSTGRESQL) {
            nodes.add(new ComponentDraft(DATABASE, "postgresql", "results-db", 0, 0,
                    new ComponentConfiguration("DEFAULT", Map.of())));
            connections.add(new Connection(WORKER, "result", DATABASE));
            versions.put(ComponentType.POSTGRESQL, 1);
        } else if (resultStore == ComponentType.REDIS) {
            nodes.add(new ComponentDraft(CACHE, "redis", "results-cache", 0, 0,
                    new ComponentConfiguration("DEFAULT", Map.of())));
            connections.add(new Connection(WORKER, "result", CACHE));
            versions.put(ComponentType.REDIS, 1);
        }
        scenario.replaceGraph(1, nodes, connections, workload, templates);
        Execution execution = new Execution(scenario, versions, workload == null ? null : 1);
        ReflectionTestUtils.setField(execution, "id", id);
        return execution;
    }

    static Execution sharedStoreExecution(Long id) {
        Map<String, ComponentTemplate> templates = Map.of(
                "http-service", new ComponentTemplate("http-service", "HTTP Service", ComponentType.HTTP_SERVICE,
                        true, new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0))),
                "rabbitmq", new ComponentTemplate("rabbitmq", "RabbitMQ", ComponentType.RABBITMQ, true,
                        new ComponentConfiguration("DEFAULT", Map.of())),
                "worker", new ComponentTemplate("worker", "Worker", ComponentType.WORKER, true,
                        new ComponentConfiguration("CONSUMER",
                                Map.of("processingMs", 100, "failurePercent", 0, "maxAttempts", 3))),
                "postgresql", new ComponentTemplate("postgresql", "PostgreSQL", ComponentType.POSTGRESQL, true,
                        new ComponentConfiguration("DEFAULT", Map.of())),
                "redis", new ComponentTemplate("redis", "Redis", ComponentType.REDIS, true,
                        new ComponentConfiguration("DEFAULT", Map.of())));
        Scenario scenario = new Scenario(new Project(
                new User("alice", "hash", "alice@example.com", "Alice", UserRole.USER), "Lab", null), "Run", null);
        scenario.replaceGraph(1, List.of(
                new ComponentDraft(ORDERS, "http-service", "orders-api", 0, 0,
                        new ComponentConfiguration("CACHE_ASIDE", Map.of("responseDelayMs", 0))),
                new ComponentDraft(STOCK, "http-service", "tasks-api", 0, 0,
                        new ComponentConfiguration("QUEUE_PRODUCER", Map.of("responseDelayMs", 0))),
                new ComponentDraft(BROKER, "rabbitmq", "tasks-broker", 0, 0,
                        new ComponentConfiguration("DEFAULT", Map.of())),
                new ComponentDraft(WORKER, "worker", "tasks-worker", 0, 0,
                        new ComponentConfiguration("CONSUMER",
                                Map.of("processingMs", 50, "failurePercent", 0, "maxAttempts", 3))),
                new ComponentDraft(DATABASE, "postgresql", "shared-db", 0, 0,
                        new ComponentConfiguration("DEFAULT", Map.of())),
                new ComponentDraft(CACHE, "redis", "shared-cache", 0, 0,
                        new ComponentConfiguration("DEFAULT", Map.of()))),
                List.of(
                        new Connection(ORDERS, "database", DATABASE),
                        new Connection(ORDERS, "cache", CACHE),
                        new Connection(STOCK, "queue", BROKER),
                        new Connection(WORKER, "queue", BROKER),
                        new Connection(WORKER, "result", DATABASE)),
                null, templates);
        Execution execution = new Execution(scenario, Map.of(
                ComponentType.HTTP_SERVICE, 1,
                ComponentType.RABBITMQ, 1,
                ComponentType.WORKER, 2,
                ComponentType.POSTGRESQL, 1,
                ComponentType.REDIS, 1), null);
        ReflectionTestUtils.setField(execution, "id", id);
        return execution;
    }

    static String reference(String path) throws IOException {
        try (InputStream input = PlanCompilerTests.class.getClassLoader().getResourceAsStream(path)) {
            return new String(input.readAllBytes(), StandardCharsets.UTF_8);
        }
    }
}
