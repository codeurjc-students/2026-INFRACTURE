package es.codeurjc.infracture.execution.api;

import static es.codeurjc.infracture.shared.api.ProblemResponses.problem;
import static io.restassured.RestAssured.given;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.containsInAnyOrder;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.empty;
import static org.hamcrest.Matchers.equalTo;
import static org.hamcrest.Matchers.hasItem;
import static org.hamcrest.Matchers.hasItems;
import static org.hamcrest.Matchers.hasKey;
import static org.hamcrest.Matchers.matchesPattern;
import static org.hamcrest.Matchers.not;
import static org.hamcrest.Matchers.notNullValue;
import static org.hamcrest.Matchers.nullValue;
import static org.hamcrest.Matchers.startsWith;
import static org.junit.jupiter.api.Assertions.assertTimeoutPreemptively;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doNothing;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import es.codeurjc.infracture.execution.application.ComponentStatus;
import es.codeurjc.infracture.execution.application.ExecutionReconciler;
import es.codeurjc.infracture.execution.application.LoadReport;
import es.codeurjc.infracture.execution.application.LogLine;
import es.codeurjc.infracture.execution.application.RuntimeEngine;
import es.codeurjc.infracture.execution.application.RuntimeEngineException;
import es.codeurjc.infracture.execution.application.RuntimeStatus;
import es.codeurjc.infracture.execution.application.ServiceProbe;
import es.codeurjc.infracture.execution.application.StartCancelledException;
import es.codeurjc.infracture.execution.domain.LoadSummary;
import es.codeurjc.infracture.execution.persistence.ExecutionRepository;
import es.codeurjc.infracture.identity.application.UserService;
import es.codeurjc.infracture.identity.persistence.UserRepository;
import es.codeurjc.infracture.project.api.ApiSession;
import es.codeurjc.infracture.project.persistence.ProjectRepository;
import es.codeurjc.infracture.project.persistence.ScenarioRepository;
import es.codeurjc.infracture.shared.TestDatabase;
import io.restassured.specification.RequestSpecification;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse.BodyHandlers;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.function.BooleanSupplier;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.authentication.InsufficientAuthenticationException;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.support.TransactionTemplate;

@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@TestPropertySource(locations = "classpath:admin-test.properties", properties = {
        "infracture.execution.reconciler.enabled=false",
        "infracture.execution.cleanup-retry-pause=0s",
        "infracture.execution.events.poll-interval=1h" })
class ExecutionApiSystemTests {

    static final String ORDERS = "3f0c8a1e-5b7d-4c2a-9f1e-2d6b8a4c7e10";
    static final UUID ORDERS_KEY = UUID.fromString(ORDERS);
    static final RuntimeStatus ORDERS_HEALTHY = new RuntimeStatus(Map.of(ORDERS_KEY, ComponentStatus.HEALTHY), null);
    private static final String CACHE = "0b9c8d7e-6f5a-4b3c-8d2e-1f0a9b8c7d6e";
    private static final String DATABASE = "7c2e4a6b-8d0f-4b1c-9e3a-5f7b9d1c3e5a";
    private static final String GATEWAY = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
    static final String ANOTHER_RUNNING = "Another experiment is running. Run this scenario when it ends.";

    static final TestDatabase testDatabase = TestDatabase.create();

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        testDatabase.register(registry);
    }

    @LocalServerPort
    private int port;

    @Autowired
    private ExecutionRepository executions;

    @Autowired
    private UserRepository users;

    @Autowired
    private UserService userService;

    @Autowired
    private ScenarioRepository scenarios;

    @Autowired
    private ProjectRepository projects;

    @Autowired
    private ExecutionReconciler reconciler;

    @Autowired
    private TransactionTemplate transactions;

    // Docker is exercised by ComposeRuntimeEngineIntegrationTests; here the test drives each tick by hand.
    @MockitoBean
    private RuntimeEngine engine;

    @MockitoBean
    private ServiceProbe probe;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @BeforeEach
    void clearData() {
        when(engine.status(any())).thenReturn(ORDERS_HEALTHY);
        executions.deleteAllInBatch();
        jdbcTemplate.update("UPDATE projects SET cover_scenario_id = NULL, cover_image_key = NULL");
        scenarios.deleteAllInBatch();
        projects.deleteAllInBatch();
    }

    @Test
    void reservesTheSavedRevisionAndKeepsOnlyThatScenarioReadOnly() {
        ApiSession alice = ApiSession.signUp(port);
        ApiSession bob = ApiSession.signUp(port);
        String scenario = statelessScenario(alice);
        String other = createScenario(alice);

        var created = alice.write().body(run(2)).post(scenario + "/executions");
        long id = created.then().statusCode(202)
                .body("phase", equalTo("RESERVED"))
                .body("scenarioRevision", equalTo(2))
                .body("stopCause", nullValue())
                .body("outcome", nullValue())
                .body("plan.nodes[0].key", equalTo(ORDERS))
                .body("plan.nodes[0].container.image", equalTo("infracture/demo-app:0.1.0"))
                .body("plan.nodes[0].wiring.environment.COMPONENT_NAME", equalTo("orders-api"))
                .extract().jsonPath().getLong("id");
        String location = created.header("Location");
        assertThat(location).endsWith(scenario + "/executions/" + id);
        alice.read().get(location).then().statusCode(200)
                .body("id", equalTo((int) id)).body("phase", equalTo("RESERVED"));
        bob.read().get(location).then().statusCode(404);

        alice.read().get(scenario + "/executions/current").then().statusCode(200)
                .body("id", equalTo((int) id)).body("phase", equalTo("RESERVED"))
                .body("plan.project", matchesPattern("infracture-test-[0-9a-f]{32}-exec-" + id))
                .body("plan.labels['io.infracture.instance']", startsWith("test-"));
        String readOnly = "The scenario is read-only while an experiment uses it. Stop it to edit the scenario.";
        alice.write().body(graph(2, "")).put(scenario + "/graph").then().spec(problem(409, readOnly));
        alice.write().body("{\"name\":\"Renamed\"}").put(scenario).then().spec(problem(409, readOnly));
        alice.read().get(scenario + "/graph").then().body("revision", equalTo(2));
        alice.write().body(graph(1, http(ORDERS))).put(other + "/graph").then().statusCode(200);
    }

    @Test
    void freezesTheLoadAndPlansK6ApartFromTheNodes() {
        ApiSession alice = ApiSession.signUp(port);
        String scenario = createScenario(alice);
        alice.write().body("""
                {"revision":1,"components":[%s],"connections":[],
                 "workload":{"targetKey":"%s","profile":"CONSTANT_HTTP",
                  "parameters":{"requestsPerSecond":10,"virtualUsers":5,"durationSeconds":60},"seed":42}}
                """.formatted(http(ORDERS), ORDERS)).put(scenario + "/graph").then().statusCode(200);

        alice.write().body(run(2)).post(scenario + "/executions").then().statusCode(202)
                .body("workload.targetKey", equalTo(ORDERS))
                .body("workload.profile", equalTo("CONSTANT_HTTP"))
                .body("workload.parameters.requestsPerSecond", equalTo(10))
                .body("workload.seed", equalTo(42))
                .body("plan.load.image", equalTo("infracture/load-generator:0.1.0"))
                .body("plan.load.target", equalTo(ORDERS))
                .body("plan.load.environment.TARGET_URL", equalTo("http://p-" + ORDERS + ":20000/"))
                .body("plan.load.environment.REQUESTS_PER_SECOND", equalTo("10"))
                .body("plan.proxy.routes.key", contains("workload:" + ORDERS));
        alice.read().get(scenario + "/executions/current").then().body("workload.seed", equalTo(42))
                .body("workload.summaryCollectedAt", nullValue()).body("workload.summary", nullValue());
    }

    @Test
    void runsRepeatedReadAgainstDatabaseCrudAndRejectsIncompatibleTarget() {
        ApiSession alice = ApiSession.signUp(port);
        String incompatible = createScenario(alice);
        alice.write().body("""
                {"revision":1,"components":[%s],"connections":[],
                 "workload":{"targetKey":"%s","profile":"REPEATED_READ",
                  "parameters":{"requestsPerSecond":5,"virtualUsers":2,"durationSeconds":30,"datasetSize":10},"seed":42}}
                """.formatted(http(ORDERS), ORDERS)).put(incompatible + "/graph").then().statusCode(200);

        alice.write().body(run(2)).post(incompatible + "/executions").then().statusCode(422)
                .body("issues.code", hasItem("CAPABILITY_MISMATCH"))
                .body("issues.field", hasItem("targetKey"));

        String database = "7c2e4a6b-8d0f-4b1c-9e3a-5f7b9d1c3e5a";
        String valid = createScenario(alice);
        alice.write().body("""
                {"revision":1,"components":[%s,%s],"connections":[%s],
                 "workload":{"targetKey":"%s","profile":"REPEATED_READ",
                  "parameters":{"requestsPerSecond":5,"virtualUsers":2,"durationSeconds":30,"datasetSize":10},"seed":42}}
                """.formatted(http(ORDERS, "DATABASE_CRUD"), postgresql(database),
                connection(ORDERS, "database", database), ORDERS)).put(valid + "/graph").then().statusCode(200);

        alice.write().body(run(2)).post(valid + "/executions").then().statusCode(202)
                .body("workload.profile", equalTo("REPEATED_READ"))
                .body("workload.parameters.datasetSize", equalTo(10))
                .body("workload.seed", equalTo(42))
                .body("plan.load.environment.WORKLOAD_PROFILE", equalTo("REPEATED_READ"))
                .body("plan.load.environment.DATASET_SIZE", equalTo("10"))
                .body("plan.load.environment.RANDOM_SEED", equalTo("42"));
    }

    @Test
    void runsWeightedCrudWithOperationSummaryAndRejectsInvalidWeightsOrTarget() {
        ApiSession alice = ApiSession.signUp(port);
        String scenario = createScenario(alice);

        // Weights that do not sum to 100 save as a draft with WEIGHTS_MUST_SUM_100 and block Run.
        alice.write().body("""
                {"revision":1,"components":[%s,%s],"connections":[%s],
                 "workload":{"targetKey":"%s","profile":"WEIGHTED_CRUD",
                  "parameters":{"requestsPerSecond":5,"virtualUsers":2,"durationSeconds":30,"datasetSize":10,
                   "readWeight":50,"createWeight":20,"updateWeight":20},"seed":42}}
                """.formatted(http(ORDERS, "DATABASE_CRUD"), postgresql(DATABASE),
                connection(ORDERS, "database", DATABASE), ORDERS))
                .put(scenario + "/graph").then().statusCode(200)
                .body("issues[0].code", equalTo("WEIGHTS_MUST_SUM_100"))
                .body("issues[0].field", nullValue());
        alice.write().body(run(2)).post(scenario + "/executions").then().statusCode(422)
                .body("issues[0].code", equalTo("WEIGHTS_MUST_SUM_100"));

        // Valid WEIGHTED_CRUD compiles weights into k6 env and exposes contractVersion + per-operation summary.
        alice.write().body("""
                {"revision":2,"components":[%s,%s],"connections":[%s],
                 "workload":{"targetKey":"%s","profile":"WEIGHTED_CRUD",
                  "parameters":{"requestsPerSecond":5,"virtualUsers":2,"durationSeconds":30,"datasetSize":10,
                   "readWeight":60,"createWeight":20,"updateWeight":20},"seed":42}}
                """.formatted(http(ORDERS, "DATABASE_CRUD"), postgresql(DATABASE),
                connection(ORDERS, "database", DATABASE), ORDERS))
                .put(scenario + "/graph").then().statusCode(200)
                .body("issues", equalTo(List.of()));
        long id = alice.write().body(run(3)).post(scenario + "/executions").then().statusCode(202)
                .body("workload.profile", equalTo("WEIGHTED_CRUD"))
                .body("workload.contractVersion", equalTo(2))
                .body("plan.load.environment.WORKLOAD_PROFILE", equalTo("WEIGHTED_CRUD"))
                .body("plan.load.environment.READ_WEIGHT", equalTo("60"))
                .body("plan.load.environment.CREATE_WEIGHT", equalTo("20"))
                .body("plan.load.environment.UPDATE_WEIGHT", equalTo("20"))
                .body("plan.load.environment.DATASET_SIZE", equalTo("10"))
                .extract().jsonPath().getLong("id");

        when(engine.stopLoad(any())).thenReturn(new LoadReport(0, new LoadSummary(100L, 1L, 0L, 8.2, 18.5, Map.of(
                "read", new LoadSummary.OperationSummary(60L, 0L, 6.1, 12.0),
                "create", new LoadSummary.OperationSummary(20L, 1L, 11.4, 21.0),
                "update", new LoadSummary.OperationSummary(20L, 0L, 9.0, 17.5)))));
        reconciler.reconcile();
        reconciler.reconcile();
        alice.write().post(scenario + "/executions/" + id + "/stop").then().statusCode(202);
        reconciler.reconcile();

        alice.read().get(scenario + "/executions/current").then()
                .body("phase", equalTo("RELEASED"))
                .body("workload.contractVersion", equalTo(2))
                .body("workload.summary.requests", equalTo(100))
                .body("workload.summary.operations.read.requests", equalTo(60))
                .body("workload.summary.operations.create.failedRequests", equalTo(1))
                .body("workload.summary.operations.update.p95LatencyMs", equalTo(17.5f));
    }

    @Test
    void runsTaskProducerAgainstQueueProducerWithNoConsumerWarningAndRejectsBrokerWorkerOrOtherHttpTargets() {
        ApiSession alice = ApiSession.signUp(port);

        // Non-QUEUE_PRODUCER HTTP profile cannot receive TASK_PRODUCER load.
        String stateless = createScenario(alice);
        alice.write().body("""
                {"revision":1,"components":[%s],"connections":[],
                 "workload":{"targetKey":"%s","profile":"TASK_PRODUCER",
                  "parameters":{"requestsPerSecond":5,"virtualUsers":2,"durationSeconds":30},"seed":42}}
                """.formatted(http(ORDERS), ORDERS))
                .put(stateless + "/graph").then().statusCode(200)
                .body("issues.code", hasItem("CAPABILITY_MISMATCH"))
                .body("issues.field", hasItem("targetKey"));
        alice.write().body(run(2)).post(stateless + "/executions").then().statusCode(422)
                .body("issues.code", hasItem("CAPABILITY_MISMATCH"));

        // RabbitMQ cannot be a TASK_PRODUCER target directly.
        String brokerTarget = createScenario(alice);
        alice.write().body("""
                {"revision":1,"components":[%s,%s],"connections":[%s],
                 "workload":{"targetKey":"%s","profile":"TASK_PRODUCER",
                  "parameters":{"requestsPerSecond":5,"virtualUsers":2,"durationSeconds":30},"seed":42}}
                """.formatted(http(ORDERS, "QUEUE_PRODUCER"), rabbitmq(CACHE),
                connection(ORDERS, "queue", CACHE), CACHE))
                .put(brokerTarget + "/graph").then().statusCode(200)
                .body("issues.code", hasItem("CAPABILITY_MISMATCH"))
                .body("issues.field", hasItem("targetKey"));
        alice.write().body(run(2)).post(brokerTarget + "/executions").then().statusCode(422)
                .body("issues.code", hasItem("CAPABILITY_MISMATCH"));

        // Worker cannot be a TASK_PRODUCER target.
        String workerTarget = createScenario(alice);
        alice.write().body("""
                {"revision":1,"components":[%s,%s,%s],"connections":[%s,%s],
                 "workload":{"targetKey":"%s","profile":"TASK_PRODUCER",
                  "parameters":{"requestsPerSecond":5,"virtualUsers":2,"durationSeconds":30},"seed":42}}
                """.formatted(http(ORDERS, "QUEUE_PRODUCER"), rabbitmq(CACHE), worker(GATEWAY),
                connection(ORDERS, "queue", CACHE), connection(GATEWAY, "queue", CACHE), GATEWAY))
                .put(workerTarget + "/graph").then().statusCode(200)
                .body("issues.code", hasItem("CAPABILITY_MISMATCH"))
                .body("issues.field", hasItem("targetKey"));
        alice.write().body(run(2)).post(workerTarget + "/executions").then().statusCode(422)
                .body("issues.code", hasItem("CAPABILITY_MISMATCH"));

        // Valid TASK_PRODUCER -> QUEUE_PRODUCER -> RabbitMQ without Worker warns NO_CONSUMER, runs, and keeps summary.
        String valid = createScenario(alice);
        alice.write().body("""
                {"revision":1,"components":[%s,%s],"connections":[%s],
                 "workload":{"targetKey":"%s","profile":"TASK_PRODUCER",
                  "parameters":{"requestsPerSecond":5,"virtualUsers":2,"durationSeconds":30},"seed":42}}
                """.formatted(http(ORDERS, "QUEUE_PRODUCER"), rabbitmq(CACHE),
                connection(ORDERS, "queue", CACHE), ORDERS))
                .put(valid + "/graph").then().statusCode(200)
                .body("issues.code", contains("NO_CONSUMER"))
                .body("issues[0].severity", equalTo("WARNING"));

        long id = alice.write().body(run(2)).post(valid + "/executions").then().statusCode(202)
                .body("workload.profile", equalTo("TASK_PRODUCER"))
                .body("workload.contractVersion", equalTo(1))
                .body("workload.parameters.requestsPerSecond", equalTo(5))
                .body("workload.seed", equalTo(42))
                .body("plan.load.target", equalTo(ORDERS))
                .body("plan.load.environment.WORKLOAD_PROFILE", equalTo("TASK_PRODUCER"))
                .body("plan.load.environment.TARGET_URL", equalTo("http://p-" + ORDERS + ":20001/"))
                .body("plan.load.environment.REQUESTS_PER_SECOND", equalTo("5"))
                .body("plan.load.environment.VIRTUAL_USERS", equalTo("2"))
                .body("plan.load.environment.DURATION_SECONDS", equalTo("30"))
                .body("plan.load.environment.RANDOM_SEED", equalTo("42"))
                .body("plan.load.environment", not(hasKey("QUEUE_URL")))
                .body("plan.load.environment", not(hasKey("QUEUE_PASSWORD")))
                .extract().jsonPath().getLong("id");

        when(engine.status(any())).thenReturn(new RuntimeStatus(
                Map.of(ORDERS_KEY, ComponentStatus.HEALTHY, UUID.fromString(CACHE), ComponentStatus.HEALTHY), null,
                ComponentStatus.HEALTHY));
        when(engine.stopLoad(any())).thenReturn(new LoadReport(105, new LoadSummary(25L, 2L, 0L, 9.4, 21.0, null)));
        reconciler.reconcile();
        reconciler.reconcile();
        alice.write().post(valid + "/executions/" + id + "/stop").then().statusCode(202);
        reconciler.reconcile();

        alice.read().get(valid + "/executions/current").then()
                .body("phase", equalTo("RELEASED"))
                .body("outcome", equalTo("COMPLETED"))
                .body("workload.profile", equalTo("TASK_PRODUCER"))
                .body("workload.contractVersion", equalTo(1))
                .body("workload.completed", equalTo(false))
                .body("workload.summary.requests", equalTo(25))
                .body("workload.summary.failedRequests", equalTo(2));
    }

    @Test
    void stopsTheLoadFirstAndShowsItsSummaryAfterStop() {
        ApiSession alice = ApiSession.signUp(port);
        String scenario = createScenario(alice);
        alice.write().body("""
                {"revision":1,"components":[%s],"connections":[],
                 "workload":{"targetKey":"%s","profile":"CONSTANT_HTTP",
                  "parameters":{"requestsPerSecond":10,"virtualUsers":5,"durationSeconds":60},"seed":42}}
                """.formatted(http(ORDERS), ORDERS)).put(scenario + "/graph").then().statusCode(200);
        long id = alice.write().body(run(2)).post(scenario + "/executions").then().statusCode(202)
                .extract().jsonPath().getLong("id");
        when(engine.stopLoad(any())).thenReturn(new LoadReport(105, new LoadSummary(120L, 1L, 0L, 52.5, null, null)));
        reconciler.reconcile();
        reconciler.reconcile();

        alice.write().post(scenario + "/executions/" + id + "/stop").then().statusCode(202);
        reconciler.reconcile();

        InOrder order = inOrder(engine);
        order.verify(engine).up(any(), any());
        order.verify(engine).startLoad(any(), any());
        order.verify(engine).stopLoad(any());
        order.verify(engine).down(any());
        alice.read().get(scenario + "/executions/current").then()
                .body("phase", equalTo("RELEASED"))
                .body("workload.completed", equalTo(false))
                .body("workload.summaryCollectedAt", notNullValue())
                .body("workload.summary.requests", equalTo(120))
                .body("workload.summary.failedRequests", equalTo(1))
                .body("workload.summary.averageLatencyMs", equalTo(52.5f))
                .body("workload.summary.p95LatencyMs", nullValue());
    }

    @Test
    void stopsTheRunningExecutionAndUnlocksTheScenarioOnceCleanupEnds() {
        ApiSession alice = ApiSession.signUp(port);
        String scenario = statelessScenario(alice);
        long id = alice.write().body(run(2)).post(scenario + "/executions").then().statusCode(202)
                .extract().jsonPath().getLong("id");
        String stop = scenario + "/executions/" + id + "/stop";

        when(probe.get(any())).thenReturn("{\"component\":\"orders-api\"}");
        alice.read().get(scenario + "/executions/current").then()
                .body("components[0].name", equalTo("orders-api")).body("components[0].status", nullValue());
        reconciler.reconcile();
        reconciler.reconcile();
        alice.read().get(scenario + "/executions/current").then().body("phase", equalTo("RUNNING"))
                .body("components[0].key", equalTo(ORDERS))
                .body("components[0].status", equalTo("HEALTHY"))
                .body("components[0].response", equalTo("{\"component\":\"orders-api\"}"));
        alice.write().post(stop).then().statusCode(202)
                .body("phase", equalTo("RUNNING")).body("stopCause", equalTo("STOP_REQUESTED"));
        alice.write().body(graph(2, "")).put(scenario + "/graph").then().statusCode(409);

        reconciler.reconcile();
        alice.read().get(scenario + "/executions/current").then()
                .body("phase", equalTo("RELEASED")).body("outcome", equalTo("COMPLETED"));
        alice.write().post(stop).then().statusCode(202).body("outcome", equalTo("COMPLETED"));
        alice.write().body(graph(2, http(ORDERS))).put(scenario + "/graph").then().statusCode(200);
        verify(engine).up(any(), any());
        verify(engine).down(argThat(plan -> plan.labels().equals(Map.of("io.infracture.instance",
                instanceOf(alice, scenario), "io.infracture.execution", String.valueOf(id)))));
    }

    @Test
    void reportsAFailedStartAndFreesTheInstanceAfterCleanup() {
        ApiSession alice = ApiSession.signUp(port);
        String scenario = statelessScenario(alice);
        doThrow(new RuntimeEngineException("docker compose up failed: container is unhealthy"))
                .when(engine).up(any(), any());
        alice.write().body(run(2)).post(scenario + "/executions").then().statusCode(202);

        reconciler.reconcile();
        reconciler.reconcile();

        alice.read().get(scenario + "/executions/current").then()
                .body("phase", equalTo("RELEASED")).body("outcome", equalTo("FAILED"))
                .body("failureReason", equalTo("docker compose up failed: container is unhealthy"));
        alice.write().body(run(2)).post(scenario + "/executions").then().statusCode(202)
                .body("phase", equalTo("RESERVED"));
    }

    // The engine asks whether to go on while it waits; a Stop sent meanwhile cancels the start.
    @Test
    void cancelsTheStartWhenStopArrivesBeforeTheNodesAreHealthy() {
        ApiSession alice = ApiSession.signUp(port);
        String scenario = statelessScenario(alice);
        long id = alice.write().body(run(2)).post(scenario + "/executions").then().statusCode(202)
                .extract().jsonPath().getLong("id");
        String stop = scenario + "/executions/" + id + "/stop";
        doAnswer(invocation -> {
            alice.write().post(stop).then().statusCode(202).body("phase", equalTo("STARTING"));
            alice.write().post(stop).then().statusCode(202).body("stopCause", equalTo("STOP_REQUESTED"));
            BooleanSupplier cancelled = invocation.getArgument(1);
            assertThat(cancelled.getAsBoolean()).isTrue();
            throw new StartCancelledException("docker compose up was cancelled because the execution is stopping");
        }).when(engine).up(any(), any());

        reconciler.reconcile();
        alice.read().get(scenario + "/executions/current").then()
                .body("phase", equalTo("STARTING")).body("failureReason", nullValue());
        reconciler.reconcile();

        alice.read().get(scenario + "/executions/current").then()
                .body("phase", equalTo("RELEASED")).body("outcome", equalTo("COMPLETED"))
                .body("failureReason", nullValue());
        verify(engine).down(any());
        alice.write().body(run(2)).post(scenario + "/executions").then().statusCode(202);
    }

    // After the automatic attempts, the cleanup waits for Stop. Until it succeeds, the reservation and the
    // read-only scenario stay, and the outcome stays the one the stop cause says.
    @Test
    void keepsTheScenarioLockedUntilAFailedCleanupIsRetriedWithStop() {
        ApiSession alice = ApiSession.signUp(port);
        ApiSession bob = ApiSession.signUp(port);
        String scenario = statelessScenario(alice);
        String other = statelessScenario(bob);
        long id = alice.write().body(run(2)).post(scenario + "/executions").then().statusCode(202)
                .extract().jsonPath().getLong("id");
        String stop = scenario + "/executions/" + id + "/stop";
        reconciler.reconcile();
        doThrow(new RuntimeEngineException("docker volume rm failed: volume is in use"))
                .doThrow(new RuntimeEngineException("docker volume rm failed: volume is in use"))
                .doThrow(new RuntimeEngineException("docker volume rm failed: volume is in use"))
                .doNothing()
                .when(engine).down(any());
        alice.write().post(stop).then().statusCode(202);

        for (int tick = 0; tick < 4; tick++) {
            reconciler.reconcile();
        }

        alice.read().get(scenario + "/executions/current").then()
                .body("phase", equalTo("STOPPING")).body("outcome", nullValue())
                .body("stopCause", equalTo("STOP_REQUESTED"))
                .body("cleanupFailures", equalTo(3)).body("cleanupRetryNeeded", equalTo(true))
                .body("cleanupError", equalTo("docker volume rm failed: volume is in use"));
        alice.write().body(graph(2, "")).put(scenario + "/graph").then().statusCode(409);
        bob.write().body(run(2)).post(other + "/executions").then().spec(problem(409, ANOTHER_RUNNING));

        alice.write().post(stop).then().statusCode(202)
                .body("cleanupRetryNeeded", equalTo(false)).body("cleanupFailures", equalTo(0));
        reconciler.reconcile();

        alice.read().get(scenario + "/executions/current").then()
                .body("phase", equalTo("RELEASED")).body("outcome", equalTo("COMPLETED"))
                .body("failureReason", nullValue());
        bob.write().body(run(2)).post(other + "/executions").then().statusCode(202);
    }

    @Test
    void streamsTheExecutionEventsToItsOwnerAndResumesAfterACursor() {
        ApiSession alice = ApiSession.signUp(port);
        ApiSession bob = ApiSession.signUp(port);
        String scenario = statelessScenario(alice);
        long id = alice.write().body(run(2)).post(scenario + "/executions").then().statusCode(202)
                .extract().jsonPath().getLong("id");
        String events = scenario + "/executions/" + id + "/events";
        when(engine.logs(any(), any())).thenReturn(List.of(new LogLine(ORDERS_KEY,
                Instant.parse("2026-11-21T10:00:00Z"), "connected with password=hunter2")));
        reconciler.reconcile();
        reconciler.reconcile();
        alice.write().post(scenario + "/executions/" + id + "/stop").then().statusCode(202);
        reconciler.reconcile();

        String all = alice.read().accept("text/event-stream").get(events).then().statusCode(200)
                .contentType(startsWith("text/event-stream")).extract().asString();
        List<String> sent = messages(all);
        assertThat(sent).extracting(message -> message.replaceAll("^id:\\d+\\n", "").lines().findFirst()
                .orElseThrow()).containsExactly("event:event", "event:event", "event:event", "event:state",
                        "event:log", "event:event", "event:event", "event:event");
        assertThat(all).contains("\"phase\":\"RESERVED\"", "\"cause\":\"STOP_REQUESTED\"",
                "\"phase\":\"RELEASED\"", "\"status\":\"HEALTHY\"",
                "\"line\":\"connected with password=[redacted]\"", "\"componentKey\":\"" + ORDERS + "\"")
                .doesNotContain("hunter2");

        String cursor = sent.get(4).lines().findFirst().orElseThrow().substring("id:".length());
        String rest = alice.read().accept("text/event-stream").header("Last-Event-ID", cursor).get(events)
                .then().statusCode(200).extract().asString();
        assertThat(messages(rest)).hasSize(3).allSatisfy(message -> assertThat(message).contains("event:event"));
        String lastId = sent.getLast().lines().findFirst().orElseThrow();
        assertThat(alice.read().accept("text/event-stream").queryParam("after", 999_999).get(events).then()
                .statusCode(200).extract().asString()).startsWith(lastId + "\nevent:reset")
                .contains("\"phase\":\"RELEASED\"");

        bob.read().accept("text/event-stream").get(events).then().statusCode(404);
        given().port(port).accept("text/event-stream").get(events).then().statusCode(401);
    }

    // Nothing polls here (poll interval 1h, heartbeat 15s): only the database notice can wake the stream.
    @Test
    void sendsANewEventToAnOpenStreamAsSoonAsItCommits() throws Exception {
        ApiSession alice = ApiSession.signUp(port);
        String scenario = statelessScenario(alice);
        long id = alice.write().body(run(2)).post(scenario + "/executions").then().statusCode(202)
                .extract().jsonPath().getLong("id");
        HttpRequest request = HttpRequest.newBuilder(
                URI.create("http://localhost:" + port + scenario + "/executions/" + id + "/events"))
                .header("Accept", "text/event-stream").header("Cookie", alice.cookieHeader()).build();

        try (HttpClient client = HttpClient.newHttpClient();
                Stream<String> body = client.send(request, BodyHandlers.ofLines()).body()) {
            Iterator<String> lines = body.iterator();
            assertTimeoutPreemptively(Duration.ofSeconds(10), () -> readUntil(lines, "\"phase\":\"RESERVED\""));
            alice.write().post(scenario + "/executions/" + id + "/stop").then().statusCode(202);

            assertTimeoutPreemptively(Duration.ofSeconds(10),
                    () -> readUntil(lines, "\"cause\":\"STOP_REQUESTED\""));
        }
    }

    // The slow trigger keeps the log lines uncommitted, with their ids already taken, while Stop arrives.
    @Test
    void sendsEveryStoredEventInOrderWhenStopArrivesDuringALogWrite() throws Exception {
        ApiSession alice = ApiSession.signUp(port);
        String scenario = statelessScenario(alice);
        long id = alice.write().body(run(2)).post(scenario + "/executions").then().statusCode(202)
                .extract().jsonPath().getLong("id");
        reconciler.reconcile();
        when(engine.logs(any(), any())).thenReturn(List.of(
                new LogLine(ORDERS_KEY, Instant.parse("2026-12-27T10:00:00Z"), "first"),
                new LogLine(ORDERS_KEY, Instant.parse("2026-12-27T10:00:01Z"), "second")));
        HttpRequest request = HttpRequest.newBuilder(
                URI.create("http://localhost:" + port + scenario + "/executions/" + id + "/events"))
                .header("Accept", "text/event-stream").header("Cookie", alice.cookieHeader()).build();
        RequestSpecification stop = alice.write();
        jdbcTemplate.execute("""
                CREATE FUNCTION slow_log() RETURNS trigger LANGUAGE plpgsql AS
                $$ BEGIN PERFORM pg_sleep(0.5); RETURN NEW; END $$""");
        jdbcTemplate.execute("""
                CREATE TRIGGER tr_slow_log BEFORE INSERT ON execution_events
                FOR EACH ROW WHEN (NEW.kind = 'LOG') EXECUTE FUNCTION slow_log()""");

        List<String> received = new ArrayList<>();
        try (ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor();
                HttpClient client = HttpClient.newHttpClient();
                Stream<String> body = client.send(request, BodyHandlers.ofLines()).body()) {
            Future<?> tick = executor.submit(reconciler::reconcile);
            assertTimeoutPreemptively(Duration.ofSeconds(10), () -> {
                while (Boolean.FALSE.equals(jdbcTemplate.queryForObject("""
                        SELECT EXISTS (SELECT 1 FROM pg_stat_activity
                        WHERE datname = current_database() AND wait_event = 'PgSleep')""", Boolean.class))) {
                    Thread.sleep(10);
                }
            });
            stop.post(scenario + "/executions/" + id + "/stop").then().statusCode(202);
            tick.get();
            reconciler.reconcile();

            assertTimeoutPreemptively(Duration.ofSeconds(10), () -> body.forEach(received::add));
        } finally {
            jdbcTemplate.execute("DROP FUNCTION slow_log() CASCADE");
        }

        List<String> stored = jdbcTemplate.queryForList(
                "SELECT 'id:' || id FROM execution_events WHERE execution_id = ? ORDER BY id", String.class, id);
        assertThat(received).filteredOn(line -> line.startsWith("id:")).isEqualTo(stored);
        assertThat(received).filteredOn(line -> line.equals("event:log")).hasSize(2);
        assertThat(received).noneMatch(line -> line.equals("event:reset"));
    }

    @Test
    void endsTheStreamOfAFinishedExecutionWithItsFinalStateWhenThereIsNothingElseToSend() {
        ApiSession alice = ApiSession.signUp(port);
        String scenario = statelessScenario(alice);
        long id = alice.write().body(run(2)).post(scenario + "/executions").then().statusCode(202)
                .extract().jsonPath().getLong("id");
        String events = scenario + "/executions/" + id + "/events";
        alice.write().post(scenario + "/executions/" + id + "/stop").then().statusCode(202);
        reconciler.reconcile();
        Long last = jdbcTemplate.queryForObject("SELECT max(id) FROM execution_events WHERE execution_id = ?",
                Long.class, id);

        String caughtUp = alice.read().accept("text/event-stream").header("Last-Event-ID", last).get(events)
                .then().statusCode(200).extract().asString();
        assertThat(messages(caughtUp)).singleElement().asString().startsWith("id:" + last + "\nevent:reset\n")
                .contains("\"phase\":\"RELEASED\"", "\"outcome\":\"COMPLETED\"");

        jdbcTemplate.update("DELETE FROM execution_events WHERE execution_id = ?", id);
        String empty = alice.read().accept("text/event-stream").get(events)
                .then().statusCode(200).extract().asString();
        assertThat(messages(empty)).singleElement().asString().startsWith("event:reset\n")
                .contains("\"phase\":\"RELEASED\"", "\"outcome\":\"COMPLETED\"");
    }

    @Test
    void endsAnOpenStreamWhenThePasswordChangeRevokesItsSession() throws Exception {
        ApiSession alice = ApiSession.signUp(port);
        String scenario = statelessScenario(alice);
        long id = alice.write().body(run(2)).post(scenario + "/executions").then().statusCode(202)
                .extract().jsonPath().getLong("id");
        HttpRequest request = HttpRequest.newBuilder(
                URI.create("http://localhost:" + port + scenario + "/executions/" + id + "/events"))
                .header("Accept", "text/event-stream").header("Cookie", alice.cookieHeader()).build();

        try (HttpClient client = HttpClient.newHttpClient();
                Stream<String> body = client.send(request, BodyHandlers.ofLines()).body()) {
            Iterator<String> lines = body.iterator();
            assertTimeoutPreemptively(Duration.ofSeconds(10), () -> readUntil(lines, "\"phase\":\"RESERVED\""));
            alice.write().body("""
                    {"currentPassword":"A secure integration password 2026!",
                     "newPassword":"Another secure password 2027!"}
                    """).put("/api/v1/users/me/password").then().statusCode(200);
            // The stop event wakes the stream, whose next read finds the session revoked.
            alice.write().post(scenario + "/executions/" + id + "/stop").then().statusCode(202);

            List<String> rest = new ArrayList<>();
            assertTimeoutPreemptively(Duration.ofSeconds(10), () -> lines.forEachRemaining(rest::add));
            assertThat(rest).noneMatch(line -> line.contains("STOP_REQUESTED"));
        }
    }

    @Test
    void deactivatingAccountClosesOpenSseImmediatelyStopsExecutionRetriesCleanupAndKeepsHistory() throws Exception {
        ApiSession admin = ApiSession.login(port, "admin@example.com", "A secure initial admin 2026!");
        ApiSession alice = ApiSession.signUp(port);
        long aliceId = alice.read().get("/api/v1/users/me").then().statusCode(200).extract().jsonPath().getLong("id");
        String aliceEmail = alice.read().get("/api/v1/users/me").then().statusCode(200).extract().jsonPath()
                .getString("email");
        String scenario = statelessScenario(alice);

        long execId = alice.write().body(run(2)).post(scenario + "/executions").then().statusCode(202)
                .extract().jsonPath().getLong("id");
        reconciler.reconcile(); // RESERVED -> RUNNING

        admin.read().get("/api/v1/admin/users/" + aliceId)
                .then().statusCode(200)
                .body("active", equalTo(true))
                .body("activeExecution", nullValue());

        HttpRequest sseRequest = HttpRequest.newBuilder(
                URI.create("http://localhost:" + port + scenario + "/executions/" + execId + "/events"))
                .header("Accept", "text/event-stream").header("Cookie", alice.cookieHeader()).build();

        try (HttpClient client = HttpClient.newHttpClient();
                Stream<String> body = client.send(sseRequest, BodyHandlers.ofLines()).body()) {
            Iterator<String> lines = body.iterator();
            assertTimeoutPreemptively(Duration.ofSeconds(10), () -> readUntil(lines, "\"phase\":\"RUNNING\""));

            admin.write().post("/api/v1/admin/users/" + aliceId + "/deactivate")
                    .then().statusCode(200)
                    .body("active", equalTo(false))
                    .body("activeExecution.phase", equalTo("RUNNING"))
                    .body("activeExecution.stopCause", equalTo("ACCOUNT_DEACTIVATED"))
                    .body("activeExecution.cleanupFailures", equalTo(0))
                    .body("activeExecution.cleanupRetryNeeded", equalTo(false));

            // Open SSE stream closes immediately (without waiting for the 15s heartbeat) and leaks no new events.
            List<String> rest = new ArrayList<>();
            assertTimeoutPreemptively(Duration.ofSeconds(5), () -> lines.forEachRemaining(rest::add));
            assertThat(rest).noneMatch(line -> line.contains("ACCOUNT_DEACTIVATED"));
        }

        alice.read().get(scenario + "/executions/" + execId + "/events").then().statusCode(401);
        alice.write().post(scenario + "/executions/" + execId + "/stop").then().statusCode(401);
        alice.read().get("/api/v1/executions").then().statusCode(401);

        doThrow(new RuntimeEngineException("docker compose down failed: busy")).when(engine).down(any());
        for (int i = 0; i < 4; i++) {
            reconciler.reconcile();
        }
        admin.read().get("/api/v1/admin/users/" + aliceId)
                .then().statusCode(200)
                .body("active", equalTo(false))
                .body("activeExecution.phase", equalTo("STOPPING"))
                .body("activeExecution.stopCause", equalTo("ACCOUNT_DEACTIVATED"))
                .body("activeExecution.cleanupFailures", equalTo(3))
                .body("activeExecution.cleanupError", equalTo("docker compose down failed: busy"))
                .body("activeExecution.cleanupRetryNeeded", equalTo(true));

        ApiSession bob = ApiSession.signUp(port);
        String bobScenario = statelessScenario(bob);
        bob.write().body(run(2)).post(bobScenario + "/executions")
                .then().spec(problem(409, ANOTHER_RUNNING));

        doNothing().when(engine).down(any());
        admin.write().post("/api/v1/admin/users/" + aliceId + "/deactivate")
                .then().statusCode(200)
                .body("activeExecution.cleanupFailures", equalTo(0))
                .body("activeExecution.cleanupRetryNeeded", equalTo(false));

        reconciler.reconcile(); // Releases execution.
        admin.read().get("/api/v1/admin/users/" + aliceId)
                .then().statusCode(200)
                .body("active", equalTo(false))
                .body("activeExecution", nullValue());

        admin.write().post("/api/v1/admin/users/" + aliceId + "/reactivate")
                .then().statusCode(200)
                .body("active", equalTo(true))
                .body("activeExecution", nullValue());

        ApiSession aliceFresh = ApiSession.login(port, aliceEmail, "A secure integration password 2026!");
        aliceFresh.read().queryParam("result", "INTERRUPTED").get("/api/v1/executions")
                .then().statusCode(200)
                .body("content.find { it.id == " + execId + " }.scenarioName", equalTo("Run"))
                .body("content.find { it.id == " + execId + " }.phase", equalTo("RELEASED"))
                .body("content.find { it.id == " + execId + " }.stopCause", equalTo("ACCOUNT_DEACTIVATED"))
                .body("content.find { it.id == " + execId + " }.outcome", equalTo("INTERRUPTED"))
                .body("content.find { it.id == " + execId + " }.interruptedAt", nullValue());

        aliceFresh.read().get(scenario + "/executions/" + execId)
                .then().statusCode(200)
                .body("stopCause", equalTo("ACCOUNT_DEACTIVATED"))
                .body("outcome", equalTo("INTERRUPTED"))
                .body("interruptedAt", nullValue());

        List<String> stopCauses = aliceFresh.read().queryParam("category", "EVENTS")
                .get(scenario + "/executions/" + execId + "/event-page")
                .then().statusCode(200)
                .extract().jsonPath().getList("items.findAll { it.type == 'STOP' }.cause");
        assertThat(stopCauses).containsExactly("ACCOUNT_DEACTIVATED");
    }

    @Test
    void deactivatingAccountDuringStartupCancelsStartAndReleasesAsInterrupted() throws Exception {
        ApiSession admin = ApiSession.login(port, "admin@example.com", "A secure initial admin 2026!");
        ApiSession alice = ApiSession.signUp(port);
        long aliceId = alice.read().get("/api/v1/users/me").then().statusCode(200).extract().jsonPath().getLong("id");
        String scenario = statelessScenario(alice);

        long execId = alice.write().body(run(2)).post(scenario + "/executions").then().statusCode(202)
                .extract().jsonPath().getLong("id");

        CountDownLatch starting = new CountDownLatch(1);
        CountDownLatch deactivated = new CountDownLatch(1);
        doAnswer(invocation -> {
            BooleanSupplier stopping = invocation.getArgument(1);
            starting.countDown();
            deactivated.await();
            if (stopping.getAsBoolean()) {
                throw new StartCancelledException("Account deactivated during startup");
            }
            return null;
        }).when(engine).up(any(), any());

        try (ExecutorService pool = Executors.newSingleThreadExecutor()) {
            Future<?> startTick = pool.submit(reconciler::reconcile);
            starting.await();

            admin.write().post("/api/v1/admin/users/" + aliceId + "/deactivate")
                    .then().statusCode(200)
                    .body("active", equalTo(false))
                    .body("activeExecution.phase", equalTo("STARTING"))
                    .body("activeExecution.stopCause", equalTo("ACCOUNT_DEACTIVATED"));
            deactivated.countDown();
            startTick.get();
        }

        reconciler.reconcile(); // Cleanup after cancelled start.
        assertThat(executions.findById(execId).orElseThrow().getOutcome().name()).isEqualTo("INTERRUPTED");
        assertThat(executions.findById(execId).orElseThrow().getStopCause().name()).isEqualTo("ACCOUNT_DEACTIVATED");
        admin.read().get("/api/v1/admin/users/" + aliceId)
                .then().statusCode(200)
                .body("activeExecution", nullValue());
    }

    @Test
    void blocksInFlightRunBehindDeactivationAndRejectsCredentialChangeOnInactiveAccount() throws Exception {
        ApiSession admin = ApiSession.login(port, "admin@example.com", "A secure initial admin 2026!");
        ApiSession alice = ApiSession.signUp(port);
        long aliceId = alice.read().get("/api/v1/users/me").then().statusCode(200).extract().jsonPath().getLong("id");
        String aliceEmail = alice.read().get("/api/v1/users/me").then().statusCode(200).extract().jsonPath()
                .getString("email");
        String scenario = statelessScenario(alice);

        // Hold a transaction locking Alice's row so an authenticated Run request waits behind deactivation.
        CountDownLatch locked = new CountDownLatch(1);
        CountDownLatch releaseLock = new CountDownLatch(1);
        try (ExecutorService pool = Executors.newFixedThreadPool(2)) {
            Future<?> deactivateTx = pool.submit(() -> transactions.executeWithoutResult(status -> {
                var user = users.findWithLockById(aliceId).orElseThrow();
                locked.countDown();
                try {
                    releaseLock.await();
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
                user.deactivate();
                users.saveAndFlush(user);
            }));
            locked.await();

            // This request passes JwtRequestFilter while Alice is still active, then blocks on users lock!
            Future<Integer> racedRunStatus = pool.submit(() -> alice.write().body(run(2))
                    .post(scenario + "/executions").then().extract().statusCode());
            awaitRowLockWaiterOnUsers();
            releaseLock.countDown();
            deactivateTx.get();

            assertThat(racedRunStatus.get()).isEqualTo(401);
            assertThat(executions.findByReleasedAtIsNull()).isEmpty();
        }

        // A credential change that reaches the service after deactivation fails with a 401-mapped error and
        // does not bump tokenVersion, so reactivation never revives any pre-deactivation token.
        int versionBefore = users.findById(aliceId).orElseThrow().getTokenVersion();
        assertThatThrownBy(
                () -> userService.changePassword(aliceId, "A secure integration password 2026!",
                        "Another raced password 2027!"))
                .isInstanceOf(InsufficientAuthenticationException.class);
        assertThat(users.findById(aliceId).orElseThrow().getTokenVersion()).isEqualTo(versionBefore);

        admin.write().post("/api/v1/admin/users/" + aliceId + "/reactivate").then().statusCode(200);
        alice.read().get("/api/v1/users/me").then().statusCode(401);
        ApiSession.login(port, aliceEmail, "A secure integration password 2026!")
                .read().get("/api/v1/users/me").then().statusCode(200).body("email", equalTo(aliceEmail));
    }

    // Without this wait the deactivation could commit first and JwtRequestFilter alone would return 401.
    private void awaitRowLockWaiterOnUsers() throws InterruptedException {
        Instant deadline = Instant.now().plusSeconds(10);
        while (jdbcTemplate.queryForObject("""
                SELECT count(*) FROM pg_stat_activity
                WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE '%users%'
                """, Integer.class) == 0) {
            assertThat(Instant.now()).as("Run request waiting on the users row lock").isBefore(deadline);
            Thread.sleep(20);
        }
    }

    @Test
    void hidesStopFromOtherUsers() {
        ApiSession alice = ApiSession.signUp(port);
        ApiSession bob = ApiSession.signUp(port);
        String scenario = statelessScenario(alice);
        long id = alice.write().body(run(2)).post(scenario + "/executions").then().statusCode(202)
                .extract().jsonPath().getLong("id");

        bob.write().post(scenario + "/executions/" + id + "/stop").then().statusCode(404);
        alice.read().get(scenario + "/executions/current").then().body("stopCause", nullValue());
    }

    @Test
    void returnsTheSameExecutionWhenRunIsRepeated() {
        ApiSession alice = ApiSession.signUp(port);
        String scenario = statelessScenario(alice);

        long first = alice.write().body(run(2)).post(scenario + "/executions").then().statusCode(202)
                .extract().jsonPath().getLong("id");
        long second = alice.write().body(run(2)).post(scenario + "/executions").then().statusCode(202)
                .extract().jsonPath().getLong("id");

        assertThat(second).isEqualTo(first);
        assertThat(executions.count()).isEqualTo(1);
    }

    @Test
    void rejectsARunFromAnotherUserWithoutShowingTheirExecution() {
        ApiSession alice = ApiSession.signUp(port);
        ApiSession bob = ApiSession.signUp(port);
        String aliceScenario = statelessScenario(alice);
        String bobScenario = statelessScenario(bob);
        alice.write().body(run(2)).post(aliceScenario + "/executions").then().statusCode(202);

        bob.write().body(run(2)).post(bobScenario + "/executions").then().spec(problem(409, ANOTHER_RUNNING));
        bob.read().get(bobScenario + "/executions/current").then().statusCode(204);
        bob.read().get(aliceScenario + "/executions/current").then().statusCode(404);
    }

    @Test
    void rejectsAStaleRevisionAndScenariosWithBlockingErrors() {
        ApiSession alice = ApiSession.signUp(port);
        String stateless = statelessScenario(alice);
        String empty = createScenario(alice);

        alice.write().body(run(1)).post(stateless + "/executions").then()
                .spec(problem(409, "The scenario was saved after revision 1. Reload it to run revision 2."));
        alice.write().body(run(1)).post(empty + "/executions").then()
                .spec(problem(422, "The scenario has errors that block Run"))
                .body("issues[0].code", equalTo("EMPTY_SCENARIO"));
        alice.write().body("{}").post(stateless + "/executions").then().statusCode(400);

        assertThat(executions.count()).isZero();
    }

    @Test
    void runsAWorkerWithRabbitmqWithoutOptionalStorageAndProtectsPrivateMetrics() {
        ApiSession alice = ApiSession.signUp(port);
        ApiSession bob = ApiSession.signUp(port);

        String missingBroker = createScenario(alice);
        alice.write().body(graph(1, worker(ORDERS), "")).put(missingBroker + "/graph").then().statusCode(200);
        alice.write().body(run(2)).post(missingBroker + "/executions").then().statusCode(422)
                .body("issues[0].code", equalTo("MISSING_CONNECTION"))
                .body("issues[0].field", equalTo("queue"));

        String workerScenario = createScenario(alice);
        alice.write().body(graph(1,
                http(GATEWAY, "tasks-api", "QUEUE_PRODUCER") + "," + rabbitmq(CACHE) + "," + worker(ORDERS),
                connection(GATEWAY, "queue", CACHE) + "," + connection(ORDERS, "queue", CACHE)))
                .put(workerScenario + "/graph").then()
                .statusCode(200)
                .body("issues.findAll { it.code == 'NO_CONSUMER' }", empty());

        long executionId = alice.write().body(run(2)).post(workerScenario + "/executions").then()
                .statusCode(202)
                .body("components.find { it.key == '" + ORDERS + "' }.type", equalTo("WORKER"))
                .body("components.find { it.key == '" + ORDERS + "' }.name", equalTo("orders-worker"))
                .body("plan.nodes.find { it.key == '" + ORDERS + "' }.wiring.environment.APP_ROLE", equalTo("worker"))
                .body("plan.nodes.find { it.key == '" + ORDERS + "' }.wiring.environment.APP_MODE", equalTo("CONSUMER"))
                .body("plan.nodes.find { it.key == '" + ORDERS + "' }.wiring.environment.PROCESSING_MS", equalTo("100"))
                .body("plan.nodes.find { it.key == '" + ORDERS + "' }.wiring.environment.CONCURRENCY", equalTo("1"))
                .body("plan.nodes.find { it.key == '" + ORDERS + "' }.wiring.environment.FAILURE_PERCENT", equalTo("0"))
                .body("plan.nodes.find { it.key == '" + ORDERS + "' }.wiring.environment.MAX_ATTEMPTS", equalTo("3"))
                .body("plan.nodes.find { it.key == '" + ORDERS + "' }.wiring.environment.QUEUE_URL",
                        equalTo("amqp://p-" + CACHE + ":20001"))
                .body("plan.nodes.find { it.key == '" + ORDERS + "' }.wiring.secrets.QUEUE_PASSWORD", equalTo(CACHE))
                .body("plan.nodes.find { it.key == '" + ORDERS + "' }.evidence", nullValue())
                .extract().jsonPath().getLong("id");

        transactions.executeWithoutResult(_ -> assertThat(executions.findById(executionId))
                .hasValueSatisfying(saved -> assertThat(saved.getComponents()).anySatisfy(component -> {
                    assertThat(component.getKey().toString()).isEqualTo(ORDERS);
                    assertThat(component.getContractVersion()).isEqualTo(3);
                    assertThat(component.getProfile()).isEqualTo("CONSUMER");
                    assertThat(component.getParameters())
                            .containsExactlyInAnyOrderEntriesOf(Map.of("processingMs", 100, "concurrency", 1,
                                    "failurePercent", 0, "maxAttempts", 3));
                })));

        alice.read().get(workerScenario + "/executions/" + executionId + "/metrics").then()
                .statusCode(200)
                .body("components.find { it.key == '" + ORDERS + "' }.counters.name",
                        containsInAnyOrder("tasks_completed", "tasks_retried", "tasks_failed",
                                "processing_time_avg_ms"))
                .body("components.find { it.key == '" + ORDERS
                        + "' }.counters.find { it.name == 'processing_time_avg_ms' }.kind", equalTo("GAUGE"))
                .body("components.find { it.key == '" + ORDERS
                        + "' }.counters.find { it.name == 'processing_time_avg_ms' }.unit", equalTo("ms"));

        bob.read().get(workerScenario + "/executions/" + executionId).then().statusCode(404);
        bob.read().get(workerScenario + "/executions/" + executionId + "/metrics").then().statusCode(404);
    }

    @Test
    void runsWorkerWithOptionalPostgresqlOrRedisResultStoreAndRejectsMultipleDestinations() {
        ApiSession alice = ApiSession.signUp(port);
        String broker = "5f6e7d8c-9b0a-4c1d-8e2f-3a4b5c6d7e8f";
        String secondDb = "6a7b8c9d-0e1f-4a2b-9c3d-4e5f6a7b8c9d";
        String secondCache = "7b8c9d0e-1f2a-4b3c-8d4e-5f6a7b8c9d0e";

        // PostgreSQL + Redis on Worker result port saves as draft preserving connections and blocks Run.
        String bothStores = createScenario(alice);
        alice.write().body(graph(1,
                worker(ORDERS) + "," + rabbitmq(broker) + "," + postgresql(DATABASE) + "," + redis(CACHE),
                connection(ORDERS, "queue", broker) + "," + connection(ORDERS, "result", DATABASE) + ","
                        + connection(ORDERS, "result", CACHE)))
                .put(bothStores + "/graph").then().statusCode(200)
                .body("connections.size()", equalTo(3))
                .body("issues.findAll { it.severity == 'ERROR' }.code", contains("TOO_MANY_CONNECTIONS"))
                .body("issues.find { it.code == 'TOO_MANY_CONNECTIONS' }.field", equalTo("result"));
        alice.write().body(run(2)).post(bothStores + "/executions").then().statusCode(422)
                .body("issues[0].code", equalTo("TOO_MANY_CONNECTIONS"))
                .body("issues[0].field", equalTo("result"));

        // Two PostgreSQL destinations also block Run.
        String twoDbs = createScenario(alice);
        alice.write().body(graph(1,
                worker(ORDERS) + "," + rabbitmq(broker) + "," + postgresql(DATABASE) + "," + postgresql(secondDb),
                connection(ORDERS, "queue", broker) + "," + connection(ORDERS, "result", DATABASE) + ","
                        + connection(ORDERS, "result", secondDb)))
                .put(twoDbs + "/graph").then().statusCode(200)
                .body("issues.findAll { it.severity == 'ERROR' }.code", contains("TOO_MANY_CONNECTIONS"));
        alice.write().body(run(2)).post(twoDbs + "/executions").then().statusCode(422)
                .body("issues[0].code", equalTo("TOO_MANY_CONNECTIONS"));

        // Two Redis destinations also block Run.
        String twoCaches = createScenario(alice);
        alice.write().body(graph(1,
                worker(ORDERS) + "," + rabbitmq(broker) + "," + redis(CACHE) + "," + redis(secondCache),
                connection(ORDERS, "queue", broker) + "," + connection(ORDERS, "result", CACHE) + ","
                        + connection(ORDERS, "result", secondCache)))
                .put(twoCaches + "/graph").then().statusCode(200)
                .body("issues.findAll { it.severity == 'ERROR' }.code", contains("TOO_MANY_CONNECTIONS"));
        alice.write().body(run(2)).post(twoCaches + "/executions").then().statusCode(422)
                .body("issues[0].code", equalTo("TOO_MANY_CONNECTIONS"));
        assertThat(executions.count()).isZero();

        // Worker + RabbitMQ + shared PostgreSQL with DATABASE_CRUD runs without duplicating PostgreSQL.
        String pgScenario = createScenario(alice);
        alice.write().body(graph(1,
                http(GATEWAY, "crud-api", "DATABASE_CRUD") + "," + rabbitmq(broker) + "," + worker(ORDERS) + ","
                        + postgresql(DATABASE),
                connection(GATEWAY, "database", DATABASE) + "," + connection(ORDERS, "queue", broker) + ","
                        + connection(ORDERS, "result", DATABASE)))
                .put(pgScenario + "/graph").then().statusCode(200)
                .body("issues.findAll { it.severity == 'ERROR' }", empty());

        long pgExecId = alice.write().body(run(2)).post(pgScenario + "/executions").then().statusCode(202)
                .body("plan.nodes.key", containsInAnyOrder(GATEWAY, broker, ORDERS, DATABASE))
                .body("plan.nodes.find { it.key == '" + ORDERS + "' }.wiring.dependencies",
                        containsInAnyOrder(broker, DATABASE))
                .body("plan.nodes.find { it.key == '" + ORDERS + "' }.wiring.environment.RESULT_URL",
                        equalTo("postgresql://p-" + DATABASE + ":20002/app"))
                .body("plan.nodes.find { it.key == '" + ORDERS + "' }.wiring.environment.RESULT_USER", equalTo("app"))
                .body("plan.nodes.find { it.key == '" + ORDERS + "' }.wiring.environment",
                        not(hasKey("RESULT_PASSWORD")))
                .body("plan.nodes.find { it.key == '" + ORDERS + "' }.wiring.environment",
                        not(hasKey("RESULT_TTL_SECONDS")))
                .body("plan.nodes.find { it.key == '" + ORDERS + "' }.wiring.secrets.RESULT_PASSWORD",
                        equalTo(DATABASE))
                .extract().jsonPath().getLong("id");

        alice.read().get(pgScenario + "/executions/" + pgExecId + "/metrics").then().statusCode(200)
                .body("components.find { it.key == '" + ORDERS + "' }.counters.name",
                        containsInAnyOrder("tasks_completed", "tasks_retried", "tasks_failed",
                                "results_written", "results_write_failed", "processing_time_avg_ms"))
                .body("components.find { it.key == '" + ORDERS
                        + "' }.counters.find { it.name == 'results_written' }.unit", equalTo("results"))
                .body("components.find { it.key == '" + DATABASE + "' }.counters", empty());

        alice.write().post(pgScenario + "/executions/" + pgExecId + "/stop").then().statusCode(202);
        reconciler.reconcile();

        // Worker + RabbitMQ + Redis runs with RESULT_TTL_SECONDS=1800, no RESULT_USER, and result counters.
        String redisScenario = createScenario(alice);
        alice.write().body(graph(1,
                rabbitmq(broker) + "," + worker(ORDERS) + "," + redis(CACHE),
                connection(ORDERS, "queue", broker) + "," + connection(ORDERS, "result", CACHE)))
                .put(redisScenario + "/graph").then().statusCode(200)
                .body("issues.findAll { it.severity == 'ERROR' }", empty());

        long redisExecId = alice.write().body(run(2)).post(redisScenario + "/executions").then().statusCode(202)
                .body("plan.nodes.key", containsInAnyOrder(broker, ORDERS, CACHE))
                .body("plan.nodes.find { it.key == '" + ORDERS + "' }.wiring.dependencies",
                        containsInAnyOrder(broker, CACHE))
                .body("plan.nodes.find { it.key == '" + ORDERS + "' }.wiring.environment.RESULT_URL",
                        equalTo("redis://p-" + CACHE + ":20001"))
                .body("plan.nodes.find { it.key == '" + ORDERS + "' }.wiring.environment.RESULT_TTL_SECONDS",
                        equalTo("1800"))
                .body("plan.nodes.find { it.key == '" + ORDERS + "' }.wiring.environment",
                        not(hasKey("RESULT_USER")))
                .body("plan.nodes.find { it.key == '" + ORDERS + "' }.wiring.environment",
                        not(hasKey("RESULT_PASSWORD")))
                .body("plan.nodes.find { it.key == '" + ORDERS + "' }.wiring.secrets.RESULT_PASSWORD",
                        equalTo(CACHE))
                .extract().jsonPath().getLong("id");

        alice.read().get(redisScenario + "/executions/" + redisExecId + "/metrics").then().statusCode(200)
                .body("components.find { it.key == '" + ORDERS + "' }.counters.name",
                        containsInAnyOrder("tasks_completed", "tasks_retried", "tasks_failed",
                                "results_written", "results_write_failed", "processing_time_avg_ms"))
                .body("components.find { it.key == '" + CACHE + "' }.counters", empty());
    }

    @Test
    void runsADatabaseCrudServiceOnlyWithItsTemporaryPostgresql() {
        ApiSession alice = ApiSession.signUp(port);
        String alone = createScenario(alice);
        alice.write().body(graph(1, http(ORDERS, "DATABASE_CRUD"), "")).put(alone + "/graph").then()
                .statusCode(200);
        String withDatabase = createScenario(alice);
        alice.write().body(graph(1, http(ORDERS, "DATABASE_CRUD") + "," + postgresql(DATABASE),
                connection(ORDERS, "database", DATABASE))).put(withDatabase + "/graph").then().statusCode(200);

        alice.write().body(run(2)).post(alone + "/executions").then().statusCode(422)
                .body("issues[0].code", equalTo("MISSING_CONNECTION"))
                .body("issues[0].field", equalTo("database"));
        alice.write().body(run(2)).post(withDatabase + "/executions").then().statusCode(202)
                .body("plan.nodes.key", contains(ORDERS, DATABASE))
                .body("plan.nodes[0].wiring.dependencies", contains(DATABASE))
                .body("plan.nodes[0].wiring.environment.DATABASE_URL",
                        equalTo("postgresql://p-" + DATABASE + ":20000/app"))
                .body("plan.nodes[0].wiring.secrets.DATABASE_PASSWORD", equalTo(DATABASE))
                .body("plan.nodes[1].container.image", startsWith("postgres:18.7-alpine@sha256:"))
                .body("plan.nodes[1].container.storage.path", contains("/var/lib/postgresql", "/var/run/postgresql"))
                .body("plan.nodes[1].container.storage.kind", contains("PERSISTENT", "EPHEMERAL"))
                .body("plan.nodes[1].wiring.secrets.POSTGRES_PASSWORD", equalTo(DATABASE))
                .body("plan.nodes[1].wiring.environment", not(hasKey("POSTGRES_PASSWORD")));
    }

    @Test
    void runsACacheAsideServiceOnlyWithRedisAndPostgresqlAndRejectsIncompatibleDrafts() {
        ApiSession alice = ApiSession.signUp(port);
        String missingCache = createScenario(alice);
        alice.write().body(graph(1, http(ORDERS, "CACHE_ASIDE") + "," + postgresql(DATABASE),
                connection(ORDERS, "database", DATABASE))).put(missingCache + "/graph").then().statusCode(200);
        alice.write().body(run(2)).post(missingCache + "/executions").then().statusCode(422)
                .body("issues[0].code", equalTo("MISSING_CONNECTION"))
                .body("issues[0].field", equalTo("cache"));

        // Changing profile from CACHE_ASIDE to DATABASE_CRUD preserves the flagged cache connection as a draft
        // and blocks Run until corrected.
        String switchedProfile = createScenario(alice);
        alice.write().body(graph(1,
                http(ORDERS, "CACHE_ASIDE") + "," + redis(CACHE) + "," + postgresql(DATABASE),
                connection(ORDERS, "cache", CACHE) + "," + connection(ORDERS, "database", DATABASE)))
                .put(switchedProfile + "/graph").then().statusCode(200);
        alice.write().body(graph(2,
                http(ORDERS, "DATABASE_CRUD") + "," + redis(CACHE) + "," + postgresql(DATABASE),
                connection(ORDERS, "cache", CACHE) + "," + connection(ORDERS, "database", DATABASE)))
                .put(switchedProfile + "/graph").then().statusCode(200)
                .body("issues[0].code", equalTo("UNKNOWN_PORT"));
        alice.write().body(run(3)).post(switchedProfile + "/executions").then().statusCode(422)
                .body("issues[0].code", equalTo("UNKNOWN_PORT"));

        // Direct Redis -> PostgreSQL connection is not allowed by RedisDefinition.
        String redisToDb = createScenario(alice);
        alice.write().body(graph(1, redis(CACHE) + "," + postgresql(DATABASE),
                connection(CACHE, "database", DATABASE))).put(redisToDb + "/graph").then().statusCode(200)
                .body("issues[0].code", equalTo("UNKNOWN_PORT"));
        alice.write().body(run(2)).post(redisToDb + "/executions").then().statusCode(422)
                .body("issues[0].code", equalTo("UNKNOWN_PORT"));

        // Compatible CACHE_ASIDE + Redis + PostgreSQL with REPEATED_READ runs with both dependencies and counters.
        String valid = createScenario(alice);
        alice.write().body("""
                {"revision":1,"components":[%s,%s,%s],
                 "connections":[%s,%s],
                 "workload":{"targetKey":"%s","profile":"REPEATED_READ",
                  "parameters":{"requestsPerSecond":5,"virtualUsers":2,"durationSeconds":30,"datasetSize":10},"seed":42}}
                """.formatted(http(ORDERS, "CACHE_ASIDE"), redis(CACHE), postgresql(DATABASE),
                connection(ORDERS, "cache", CACHE), connection(ORDERS, "database", DATABASE), ORDERS))
                .put(valid + "/graph").then().statusCode(200)
                .body("issues", empty());
        alice.write().body(run(2)).post(valid + "/executions").then().statusCode(202)
                .body("plan.nodes.key", contains(ORDERS, CACHE, DATABASE))
                .body("plan.nodes[0].wiring.dependencies", containsInAnyOrder(CACHE, DATABASE))
                .body("plan.nodes[0].wiring.environment.CACHE_URL", equalTo("redis://p-" + CACHE + ":20000"))
                .body("plan.nodes[0].wiring.environment.CACHE_TTL_SECONDS", equalTo("60"))
                .body("plan.nodes[0].wiring.secrets.CACHE_PASSWORD", equalTo(CACHE))
                .body("plan.nodes[0].wiring.environment.DATABASE_URL",
                        equalTo("postgresql://p-" + DATABASE + ":20001/app"))
                .body("plan.nodes[0].wiring.secrets.DATABASE_PASSWORD", equalTo(DATABASE))
                .body("plan.nodes[0].counters.series.cache_hits.metric", equalTo("infracture_cache_hits_total"))
                .body("plan.nodes[0].counters.series.cache_misses.metric", equalTo("infracture_cache_misses_total"))
                .body("plan.nodes[0].counters.series.cache_errors.metric", equalTo("infracture_cache_errors_total"))
                .body("plan.nodes[0].counters.series.database_queries.metric",
                        equalTo("infracture_database_queries_total"))
                .body("plan.nodes[1].container.image", startsWith("redis:8-alpine@sha256:"))
                .body("plan.nodes[1].container.user.uid", equalTo(999))
                .body("plan.nodes[1].container.user.gid", equalTo(1000))
                .body("plan.nodes[1].container.storage", empty())
                .body("plan.nodes[1].wiring.secrets.REDISCLI_AUTH", equalTo(CACHE))
                .body("plan.nodes[1].wiring.environment", not(hasKey("REDISCLI_AUTH")))
                .body("plan.nodes[1].counters", nullValue());
    }

    @Test
    void runsAQueueProducerWithRabbitmqWarnsWithoutWorkerAndRejectsInvalidConnections() {
        ApiSession alice = ApiSession.signUp(port);

        // Missing required queue connection blocks Run.
        String missingQueue = createScenario(alice);
        alice.write().body(graph(1, http(ORDERS, "QUEUE_PRODUCER"), "")).put(missingQueue + "/graph").then()
                .statusCode(200);
        alice.write().body(run(2)).post(missingQueue + "/executions").then().statusCode(422)
                .body("issues[0].code", equalTo("MISSING_CONNECTION"))
                .body("issues[0].field", equalTo("queue"));

        // Connecting queue to PostgreSQL (lacks MESSAGE_BROKER) blocks Run.
        String wrongTarget = createScenario(alice);
        alice.write().body(graph(1, http(ORDERS, "QUEUE_PRODUCER") + "," + postgresql(DATABASE),
                connection(ORDERS, "queue", DATABASE))).put(wrongTarget + "/graph").then().statusCode(200)
                .body("issues[0].code", equalTo("CAPABILITY_MISMATCH"));
        alice.write().body(run(2)).post(wrongTarget + "/executions").then().statusCode(422)
                .body("issues[0].code", equalTo("CAPABILITY_MISMATCH"));

        // RabbitMQ has no outgoing ports.
        String brokerOutgoing = createScenario(alice);
        alice.write().body(graph(1, rabbitmq(CACHE) + "," + postgresql(DATABASE),
                connection(CACHE, "database", DATABASE))).put(brokerOutgoing + "/graph").then().statusCode(200)
                .body("issues[0].code", equalTo("UNKNOWN_PORT"));
        alice.write().body(run(2)).post(brokerOutgoing + "/executions").then().statusCode(422)
                .body("issues[0].code", equalTo("UNKNOWN_PORT"));

        // QUEUE_PRODUCER -> RabbitMQ without Worker warns NO_CONSUMER, still allows Run, and compiles gauges/secrets.
        String valid = createScenario(alice);
        alice.write().body(graph(1, http(ORDERS, "QUEUE_PRODUCER") + "," + rabbitmq(CACHE),
                connection(ORDERS, "queue", CACHE))).put(valid + "/graph").then().statusCode(200)
                .body("issues.code", containsInAnyOrder("NO_CONSUMER", "NO_WORKLOAD"))
                .body("issues.find { it.code == 'NO_CONSUMER' }.severity", equalTo("WARNING"));
        alice.write().body(run(2)).post(valid + "/executions").then().statusCode(202)
                .body("plan.nodes.key", contains(ORDERS, CACHE))
                .body("plan.nodes[0].wiring.dependencies", contains(CACHE))
                .body("plan.nodes[0].wiring.environment.APP_MODE", equalTo("QUEUE_PRODUCER"))
                .body("plan.nodes[0].wiring.environment.QUEUE_URL", equalTo("amqp://p-" + CACHE + ":20000"))
                .body("plan.nodes[0].wiring.environment.QUEUE_USER", equalTo("app"))
                .body("plan.nodes[0].wiring.secrets.QUEUE_PASSWORD", equalTo(CACHE))
                .body("plan.nodes[0].wiring.environment", not(hasKey("QUEUE_PASSWORD")))
                .body("plan.nodes[0].counters.series.tasks_published.metric",
                        equalTo("infracture_tasks_published_total"))
                .body("plan.nodes[0].counters.series.tasks_published.kind", equalTo("COUNTER"))
                .body("plan.nodes[0].counters.series.tasks_published.unit", equalTo("tasks"))
                .body("plan.nodes[0].counters.series.tasks_publish_failed.metric",
                        equalTo("infracture_tasks_publish_failed_total"))
                .body("plan.nodes[1].container.image", startsWith("rabbitmq:4-management-alpine@sha256:"))
                .body("plan.nodes[1].container.user.uid", equalTo(100))
                .body("plan.nodes[1].container.user.gid", equalTo(101))
                .body("plan.nodes[1].container.storage.path", contains("/var/lib/rabbitmq"))
                .body("plan.nodes[1].container.storage.kind", contains("PERSISTENT"))
                .body("plan.nodes[1].wiring.environment.RABBITMQ_DEFAULT_USER", equalTo("app"))
                .body("plan.nodes[1].wiring.secrets.RABBITMQ_DEFAULT_PASS", equalTo(CACHE))
                .body("plan.nodes[1].wiring.environment", not(hasKey("RABBITMQ_DEFAULT_PASS")))
                .body("plan.nodes[1].counters.endpoint", equalTo("http://c-" + CACHE + ":15692/metrics"))
                .body("plan.nodes[1].counters.series.messages_ready.metric", equalTo("rabbitmq_queue_messages_ready"))
                .body("plan.nodes[1].counters.series.messages_ready.kind", equalTo("GAUGE"))
                .body("plan.nodes[1].counters.series.messages_ready.unit", equalTo("messages"))
                .body("plan.nodes[1].counters.series.messages_unacked.metric",
                        equalTo("rabbitmq_queue_messages_unacked"))
                .body("plan.nodes[1].counters.series.messages_unacked.kind", equalTo("GAUGE"))
                .body("plan.nodes[1].counters.series.messages_published.metric",
                        equalTo("rabbitmq_global_messages_routed_total"))
                .body("plan.nodes[1].counters.series.messages_published.kind", equalTo("COUNTER"))
                .body("plan.nodes[1].counters.series.messages_delivered.metric",
                        equalTo("rabbitmq_global_messages_delivered_total"))
                .body("plan.nodes[1].counters.series.messages_delivered.kind", equalTo("COUNTER"));
    }

    @Test
    void runsADownstreamHttpChainAndRejectsCyclesSelfCallsAndExternalTargets() {
        ApiSession alice = ApiSession.signUp(port);
        String chain = createScenario(alice);
        alice.write().body("""
                {"revision":1,"components":[%s,%s],
                 "connections":[%s],
                 "workload":{"targetKey":"%s","profile":"CONSTANT_HTTP",
                  "parameters":{"requestsPerSecond":5,"virtualUsers":2,"durationSeconds":30},"seed":7}}
                """.formatted(http(GATEWAY, "gateway-api", "DOWNSTREAM_HTTP"), http(ORDERS, "orders-api", "STATELESS"),
                connection(GATEWAY, "downstream", ORDERS), GATEWAY))
                .put(chain + "/graph").then().statusCode(200);

        // External reference (target not in scenario) is rejected on save.
        alice.write().body(graph(2, http(GATEWAY, "gateway-api", "DOWNSTREAM_HTTP"),
                connection(GATEWAY, "downstream", CACHE)))
                .put(chain + "/graph").then().statusCode(400);

        // Cycle saves as a coherent draft with a located DEPENDENCY_CYCLE issue and blocks Run.
        String cycle = createScenario(alice);
        alice.write().body(graph(1,
                http(GATEWAY, "gateway-api", "DOWNSTREAM_HTTP") + "," + http(ORDERS, "orders-api", "DOWNSTREAM_HTTP"),
                connection(GATEWAY, "downstream", ORDERS) + "," + connection(ORDERS, "downstream", GATEWAY)))
                .put(cycle + "/graph").then().statusCode(200)
                .body("issues[0].code", equalTo("DEPENDENCY_CYCLE"));
        alice.write().body(run(2)).post(cycle + "/executions").then().statusCode(422)
                .body("issues[0].code", equalTo("DEPENDENCY_CYCLE"));

        // Self-call also blocks Run without creating an execution.
        String selfCall = createScenario(alice);
        alice.write().body(graph(1, http(GATEWAY, "gateway-api", "DOWNSTREAM_HTTP"),
                connection(GATEWAY, "downstream", GATEWAY)))
                .put(selfCall + "/graph").then().statusCode(200);
        alice.write().body(run(2)).post(selfCall + "/executions").then().statusCode(422)
                .body("issues[0].code", equalTo("DEPENDENCY_CYCLE"));
        assertThat(executions.count()).isZero();

        // Valid chain runs with DOWNSTREAM_URL/NAME/KEY, downstream counters and load aimed at the head.
        long id = alice.write().body(run(2)).post(chain + "/executions").then().statusCode(202)
                .body("plan.nodes.key", contains(GATEWAY, ORDERS))
                .body("plan.nodes[0].wiring.dependencies", contains(ORDERS))
                .body("plan.nodes[0].wiring.environment.DOWNSTREAM_URL",
                        equalTo("http://p-" + ORDERS + ":20000/"))
                .body("plan.nodes[0].wiring.environment.DOWNSTREAM_NAME", equalTo("orders-api"))
                .body("plan.nodes[0].wiring.environment.DOWNSTREAM_KEY", equalTo(ORDERS))
                .body("plan.nodes[0].counters.series.downstream_calls.metric",
                        equalTo("infracture_downstream_calls_total"))
                .body("plan.nodes[0].counters.series.downstream_failures.metric",
                        equalTo("infracture_downstream_failures_total"))
                .body("plan.nodes[0].counters.series.downstream_timeouts.metric",
                        equalTo("infracture_downstream_timeouts_total"))
                .body("plan.load.target", equalTo(GATEWAY))
                .extract().jsonPath().getLong("id");

        // Stop, release and rename the target in the canvas: the snapshot preserves original names and wiring.
        when(engine.stopLoad(any())).thenReturn(new LoadReport(null, null));
        alice.write().post(chain + "/executions/" + id + "/stop").then().statusCode(202);
        reconciler.reconcile();
        alice.write().body(graph(2,
                http(GATEWAY, "gateway-v2", "DOWNSTREAM_HTTP") + "," + http(ORDERS, "orders-v2", "STATELESS"),
                connection(GATEWAY, "downstream", ORDERS)))
                .put(chain + "/graph").then().statusCode(200);
        alice.read().get(chain + "/executions/current").then().statusCode(200)
                .body("components.name", contains("gateway-api", "orders-api"))
                .body("plan.nodes[0].wiring.environment.DOWNSTREAM_NAME", equalTo("orders-api"));
    }

    @Test
    void validatesRunsSurvivesSingleBackendFailureAndExposesPerBackendMetricsForLoadBalancer() {
        ApiSession alice = ApiSession.signUp(port);
        String scenario = createScenario(alice);
        String lbKey = "11111111-1111-4111-8111-111111111111";
        String api2 = "22222222-2222-4222-8222-222222222222";
        String repeatedRead = """
                {"targetKey":"%s","profile":"REPEATED_READ","seed":7,
                 "parameters":{"requestsPerSecond":5,"virtualUsers":2,"durationSeconds":30,"datasetSize":10}}
                """.formatted(lbKey);

        // 1. Cycle through Load Balancer is rejected with DEPENDENCY_CYCLE.
        alice.write().body("{\"revision\":1,\"components\":["
                + loadBalancer(lbKey, "edge-lb", "ROUND_ROBIN") + ","
                + http(GATEWAY, "gw", "DOWNSTREAM_HTTP") + "],\"connections\":["
                + connection(lbKey, "backends", GATEWAY) + ","
                + connection(GATEWAY, "downstream", lbKey) + "]}")
                .put(scenario + "/graph").then().statusCode(200)
                .body("issues.code", hasItem("DEPENDENCY_CYCLE"));
        alice.write().body(run(2)).post(scenario + "/executions").then().statusCode(422)
                .body("issues.code", hasItem("DEPENDENCY_CYCLE"));

        // 2. Mixed backends (CACHE_ASIDE + STATELESS) cannot accept REPEATED_READ.
        alice.write().body("{\"revision\":2,\"components\":["
                + loadBalancer(lbKey, "edge-lb", "ROUND_ROBIN") + ","
                + http(ORDERS, "api-1", "CACHE_ASIDE") + ","
                + http(api2, "api-2", "STATELESS") + ","
                + postgresql(DATABASE) + "," + redis(CACHE)
                + "],\"connections\":["
                + connection(lbKey, "backends", ORDERS) + ","
                + connection(lbKey, "backends", api2) + ","
                + connection(ORDERS, "database", DATABASE) + ","
                + connection(ORDERS, "cache", CACHE)
                + "],\"workload\":" + repeatedRead + "}")
                .put(scenario + "/graph").then().statusCode(200)
                .body("issues.code", contains("CAPABILITY_MISMATCH"));
        alice.write().body(run(3)).post(scenario + "/executions").then().statusCode(422)
                .body("issues.code", contains("CAPABILITY_MISMATCH"));

        // 3. Valid balanced graph (2 CACHE_ASIDE backends + REPEATED_READ) saves with 0 issues and runs.
        alice.write().body("{\"revision\":3,\"components\":["
                + loadBalancer(lbKey, "edge-lb", "ROUND_ROBIN") + ","
                + http(ORDERS, "api-1", "CACHE_ASIDE") + ","
                + http(api2, "api-2", "CACHE_ASIDE") + ","
                + postgresql(DATABASE) + "," + redis(CACHE)
                + "],\"connections\":["
                + connection(lbKey, "backends", ORDERS) + ","
                + connection(lbKey, "backends", api2) + ","
                + connection(ORDERS, "database", DATABASE) + ","
                + connection(ORDERS, "cache", CACHE) + ","
                + connection(api2, "database", DATABASE) + ","
                + connection(api2, "cache", CACHE)
                + "],\"workload\":" + repeatedRead + "}")
                .put(scenario + "/graph").then().statusCode(200)
                .body("issues", empty());

        long id = alice.write().body(run(4)).post(scenario + "/executions").then().statusCode(202)
                .body("plan.nodes[0].wiring.environment.HAPROXY_CONFIG", containsString("balance roundrobin"))
                .body("plan.nodes[0].wiring.dependencies", contains(api2, ORDERS))
                .body("plan.load.target", equalTo(lbKey))
                .extract().jsonPath().getLong("id");

        // 4. Start via real ExecutionReconciler (detached JPA entity), then stop api-1: stays RUNNING while peer is
        // healthy.
        UUID lbUuid = UUID.fromString(lbKey);
        UUID api1Uuid = UUID.fromString(ORDERS);
        UUID api2Uuid = UUID.fromString(api2);
        UUID dbUuid = UUID.fromString(DATABASE);
        UUID cacheUuid = UUID.fromString(CACHE);
        when(engine.status(any())).thenReturn(new RuntimeStatus(Map.of(
                lbUuid, ComponentStatus.HEALTHY,
                api1Uuid, ComponentStatus.EXITED,
                api2Uuid, ComponentStatus.HEALTHY,
                dbUuid, ComponentStatus.HEALTHY,
                cacheUuid, ComponentStatus.HEALTHY), ComponentStatus.HEALTHY, ComponentStatus.HEALTHY));
        reconciler.reconcile(); // RESERVED -> STARTING -> RUNNING
        reconciler.reconcile(); // RUNNING watch on detached Execution with api-1 EXITED

        alice.read().get(scenario + "/executions/current").then().statusCode(200)
                .body("phase", equalTo("RUNNING"))
                .body("stopCause", nullValue())
                .body("components.find { it.name == 'api-1' }.status", equalTo("EXITED"))
                .body("components.find { it.name == 'api-2' }.status", equalTo("HEALTHY"));

        // 5. GET /metrics exposes subject UUID and frozen subjectLabel for both backends.
        alice.read().get(scenario + "/executions/" + id + "/metrics").then().statusCode(200)
                .body("components.find { it.name == 'edge-lb' }.counters.name", hasItems(
                        "requests", "active_backends",
                        "backend:" + api2 + ":requests", "backend:" + api2 + ":up",
                        "backend:" + ORDERS + ":requests", "backend:" + ORDERS + ":up"))
                .body("components.find { it.name == 'edge-lb' }.counters.find { it.name == 'backend:" + ORDERS
                        + ":requests' }.subject", equalTo(ORDERS))
                .body("components.find { it.name == 'edge-lb' }.counters.find { it.name == 'backend:" + ORDERS
                        + ":requests' }.subjectLabel", equalTo("api-1"));

        // 6. Stop the second backend too -> now 0 healthy backends -> fails and cleans up.
        when(engine.status(any())).thenReturn(new RuntimeStatus(Map.of(
                lbUuid, ComponentStatus.HEALTHY,
                api1Uuid, ComponentStatus.EXITED,
                api2Uuid, ComponentStatus.EXITED,
                dbUuid, ComponentStatus.HEALTHY,
                cacheUuid, ComponentStatus.HEALTHY), ComponentStatus.HEALTHY, ComponentStatus.HEALTHY));
        when(engine.stopLoad(any())).thenReturn(new LoadReport(105, null));
        reconciler.reconcile(); // watch detects 0 healthy backends -> FAILURE
        reconciler.reconcile(); // STOPPING -> RELEASED

        alice.read().get(scenario + "/executions/current").then().statusCode(200)
                .body("phase", equalTo("RELEASED"))
                .body("outcome", equalTo("FAILED"))
                .body("failureReason", equalTo("api-1 stopped"));
    }

    @Test
    void reservesOnlyOneOfSimultaneousRunsFromDifferentUsers() throws Exception {
        int users = 4;
        List<RequestSpecification> requests = new ArrayList<>();
        List<String> paths = new ArrayList<>();
        for (int user = 0; user < users; user++) {
            ApiSession session = ApiSession.signUp(port);
            paths.add(statelessScenario(session) + "/executions");
            requests.add(session.write().body(run(2)));
        }
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService executor = Executors.newFixedThreadPool(users);
        try {
            List<Future<Integer>> results = new ArrayList<>();
            for (int user = 0; user < users; user++) {
                RequestSpecification request = requests.get(user);
                String path = paths.get(user);
                results.add(executor.submit(() -> {
                    start.await();
                    return given().spec(request).post(path).statusCode();
                }));
            }
            start.countDown();
            List<Integer> statuses = new ArrayList<>();
            for (Future<Integer> result : results) {
                statuses.add(result.get());
            }

            assertThat(statuses).containsOnly(202, 409).filteredOn(status -> status == 202).hasSize(1);
        } finally {
            executor.shutdownNow();
        }
        assertThat(executions.count()).isEqualTo(1);
    }

    // Save and Run of the same revision lock the same row, so one of them always sees the other:
    // either Run reserves revision 2 and the save is rejected, or the save wins and Run is stale.
    @Test
    void ordersASaveAndARunOfTheSameRevisionSoTheSnapshotIsOneSavedRevision() throws Exception {
        ApiSession alice = ApiSession.signUp(port);
        String renamed = graph(2, http(ORDERS).replace("orders-api", "orders-v2"));
        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            for (int round = 0; round < 5; round++) {
                executions.deleteAllInBatch();
                String scenario = statelessScenario(alice);
                // Two tabs of one browser share the session and its CSRF token.
                RequestSpecification sameCsrfToken = alice.write();
                RequestSpecification save = given().spec(sameCsrfToken).body(renamed);
                RequestSpecification reserve = given().spec(sameCsrfToken).body(run(2));
                CountDownLatch start = new CountDownLatch(1);
                Future<Integer> saved = executor.submit(() -> {
                    start.await();
                    return given().spec(save).put(scenario + "/graph").statusCode();
                });
                Future<Integer> ran = executor.submit(() -> {
                    start.await();
                    return given().spec(reserve).post(scenario + "/executions").statusCode();
                });
                start.countDown();

                if (ran.get() == 202) {
                    assertThat(saved.get()).isEqualTo(409);
                    alice.read().get(scenario + "/executions/current").then()
                            .body("scenarioRevision", equalTo(2)).body("components[0].name", equalTo("orders-api"));
                    alice.read().get(scenario + "/graph").then().body("revision", equalTo(2));
                } else {
                    assertThat(ran.get()).isEqualTo(409);
                    assertThat(saved.get()).isEqualTo(200);
                    assertThat(executions.count()).isZero();
                }
            }
        } finally {
            executor.shutdownNow();
        }
    }

    // One entry per SSE message, without the blank line that ends it.
    private static List<String> messages(String stream) {
        return Arrays.stream(stream.split("\\n\\n")).filter(message -> !message.isBlank()).toList();
    }

    private static String instanceOf(ApiSession session, String scenario) {
        return session.read().get(scenario + "/executions/current").then().extract()
                .path("plan.labels['io.infracture.instance']");
    }

    static String statelessScenario(ApiSession session) {
        String scenario = createScenario(session);
        session.write().body(graph(1, http(ORDERS))).put(scenario + "/graph").then().statusCode(200);
        return scenario;
    }

    static String createScenario(ApiSession session) {
        long project = session.write().body("{\"name\":\"Lab\"}").post("/api/v1/projects")
                .then().statusCode(201).extract().jsonPath().getLong("id");
        String path = "/api/v1/projects/" + project + "/scenarios";
        long id = session.write().body("{\"name\":\"Run\"}").post(path)
                .then().statusCode(201).extract().jsonPath().getLong("id");
        return path + "/" + id;
    }

    static String run(int revision) {
        return "{\"revision\":" + revision + "}";
    }

    private static String graph(int revision, String component) {
        return graph(revision, component, "");
    }

    private static String graph(int revision, String components, String connections) {
        return "{\"revision\":" + revision + ",\"components\":[" + components + "],\"connections\":[" + connections
                + "]}";
    }

    @Test
    void rejectsManipulatedParametersAndOverQuotaScenariosWithoutStartingRuntime() {
        ApiSession alice = ApiSession.signUp(port);

        // Tampered parameters save as a draft but block Run.
        String tampered = createScenario(alice);
        String badHttp = """
                {"key":"%s","templateKey":"http-service","name":"bad-api","position":{"x":0,"y":0},
                 "profile":"STATELESS","parameters":{"responseDelayMs":0,"responseJitterMs":0,
                 "maxConcurrentRequests":999,"errorRatePercent":0,"privileged":1}}
                """.formatted(ORDERS);
        alice.write().body(graph(1, badHttp)).put(tampered + "/graph").then().statusCode(200)
                .body("revision", equalTo(2))
                .body("components[0].parameters.maxConcurrentRequests", equalTo(999))
                .body("issues.findAll { it.severity == 'ERROR' }.code",
                        containsInAnyOrder("PARAMETER_OUT_OF_RANGE", "UNEXPECTED_PARAMETER"));
        alice.write().body(run(2)).post(tampered + "/executions").then().statusCode(422)
                .body("issues.code", hasItems("PARAMETER_OUT_OF_RANGE", "UNEXPECTED_PARAMETER"));

        // So does a scenario over the component quota, without calling Docker.
        String overQuota = createScenario(alice);
        List<String> thirteenNodes = new ArrayList<>();
        for (int i = 0; i < 13; i++) {
            thirteenNodes.add(http(UUID.randomUUID().toString(), "svc-" + i, "STATELESS"));
        }
        alice.write().body(graph(1, String.join(",", thirteenNodes), "")).put(overQuota + "/graph")
                .then().statusCode(200)
                .body("revision", equalTo(2))
                .body("components.size()", equalTo(13))
                .body("issues.find { it.code == 'SCENARIO_COMPONENT_LIMIT_EXCEEDED' }.severity", equalTo("ERROR"))
                .body("issues.find { it.code == 'SCENARIO_COMPONENT_LIMIT_EXCEEDED' }.target.kind",
                        equalTo("SCENARIO"));
        alice.write().body(run(2)).post(overQuota + "/executions").then().statusCode(422)
                .body("issues.code", hasItem("SCENARIO_COMPONENT_LIMIT_EXCEEDED"));
        assertThat(executions.count()).isZero();
        verify(engine, never()).up(any(), any());

        // A gateway accepts the loads its target can serve.
        String gatewayCrud = createScenario(alice);
        String weightedCrud = """
                {"targetKey":"%s","profile":"WEIGHTED_CRUD","seed":42,
                 "parameters":{"requestsPerSecond":5,"virtualUsers":2,"durationSeconds":30,"datasetSize":1000,
                 "readWeight":60,"createWeight":20,"updateWeight":20}}
                """.formatted(GATEWAY);
        String slowDb = """
                {"key":"%s","templateKey":"postgresql","name":"slow-db","position":{"x":0,"y":0},
                 "profile":"DEFAULT","parameters":{"queryDelayMs":150}}
                """.formatted(DATABASE);
        alice.write().body("{\"revision\":1,\"components\":["
                + http(GATEWAY, "gateway", "DOWNSTREAM_HTTP") + ","
                + http(ORDERS, "items-api", "CACHE_ASIDE") + ","
                + redis(CACHE) + "," + slowDb + "],\"connections\":["
                + connection(GATEWAY, "downstream", ORDERS) + ","
                + connection(ORDERS, "cache", CACHE) + ","
                + connection(ORDERS, "database", DATABASE) + "],\"workload\":" + weightedCrud + "}")
                .put(gatewayCrud + "/graph").then().statusCode(200)
                .body("issues", empty());
        alice.write().body(run(2)).post(gatewayCrud + "/executions").then().statusCode(202)
                .body("plan.nodes.find { it.key == '" + GATEWAY + "' }.wiring.environment.DOWNSTREAM_TIMEOUT_MS",
                        equalTo("3000"))
                .body("plan.nodes.find { it.key == '" + ORDERS + "' }.wiring.environment.DATABASE_QUERY_DELAY_MS",
                        equalTo("150"))
                .body("plan.nodes.find { it.key == '" + ORDERS + "' }.wiring.environment.INITIAL_ITEMS",
                        equalTo("1000"))
                .body("plan.nodes.find { it.key == '" + CACHE + "' }.limits.memoryBytes",
                        equalTo(134_217_728))
                .body("plan.load.environment.DATASET_SIZE", equalTo("1000"));
    }

    private static String http(String key) {
        return http(key, "STATELESS");
    }

    private static String http(String key, String profile) {
        return http(key, "orders-api", profile);
    }

    private static String http(String key, String name, String profile) {
        String parameters = switch (profile) {
            case "CACHE_ASIDE" ->
                "{\"responseDelayMs\":0,\"responseJitterMs\":0,\"maxConcurrentRequests\":20,\"errorRatePercent\":0,\"cacheTtlSeconds\":60}";
            case "DOWNSTREAM_HTTP" ->
                "{\"responseDelayMs\":0,\"responseJitterMs\":0,\"maxConcurrentRequests\":20,\"errorRatePercent\":0,\"downstreamTimeoutMs\":3000}";
            default ->
                "{\"responseDelayMs\":0,\"responseJitterMs\":0,\"maxConcurrentRequests\":20,\"errorRatePercent\":0}";
        };
        return """
                {"key":"%s","templateKey":"http-service","name":"%s","position":{"x":0,"y":0},
                 "profile":"%s","parameters":%s}
                """.formatted(key, name, profile, parameters);
    }

    private static String postgresql(String key) {
        return """
                {"key":"%s","templateKey":"postgresql","name":"orders-db","position":{"x":0,"y":0},
                 "profile":"DEFAULT","parameters":{"queryDelayMs":0}}
                """.formatted(key);
    }

    private static String connection(String source, String port, String target) {
        return "{\"sourceKey\":\"%s\",\"port\":\"%s\",\"targetKey\":\"%s\"}".formatted(source, port, target);
    }

    private static String redis(String key) {
        return """
                {"key":"%s","templateKey":"redis","name":"cache","position":{"x":0,"y":0},
                 "profile":"DEFAULT","parameters":{}}
                """.formatted(key);
    }

    private static String rabbitmq(String key) {
        return """
                {"key":"%s","templateKey":"rabbitmq","name":"broker","position":{"x":0,"y":0},
                 "profile":"DEFAULT","parameters":{}}
                """.formatted(key);
    }

    private static String worker(String key) {
        return """
                {"key":"%s","templateKey":"worker","name":"orders-worker","position":{"x":0,"y":0},
                 "profile":"CONSUMER","parameters":{"processingMs":100,"concurrency":1,"failurePercent":0,"maxAttempts":3}}
                """.formatted(key);
    }

    private static String loadBalancer(String key, String name, String profile) {
        return """
                {"key":"%s","templateKey":"load-balancer","name":"%s","position":{"x":0,"y":0},
                 "profile":"%s","parameters":{"healthCheckIntervalMs":2000,"unhealthyThreshold":2,"healthyThreshold":2}}
                """.formatted(key, name, profile);
    }

    private static void readUntil(Iterator<String> lines, String text) {
        while (lines.hasNext()) {
            if (lines.next().contains(text)) {
                return;
            }
        }
        throw new AssertionError("The stream ended before sending " + text);
    }
}
