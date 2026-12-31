package es.codeurjc.infracture.execution.api;

import static es.codeurjc.infracture.execution.api.ExecutionApiSystemTests.ORDERS;
import static es.codeurjc.infracture.execution.api.ExecutionApiSystemTests.ORDERS_KEY;
import static es.codeurjc.infracture.execution.api.ExecutionApiSystemTests.run;
import static es.codeurjc.infracture.shared.api.ProblemResponses.problem;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.empty;
import static org.hamcrest.Matchers.equalTo;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.notNullValue;
import static org.hamcrest.Matchers.nullValue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

import es.codeurjc.infracture.execution.application.ComponentStatus;
import es.codeurjc.infracture.execution.application.CounterScraper;
import es.codeurjc.infracture.execution.application.EvidenceRetentionService;
import es.codeurjc.infracture.execution.application.ExecutionReconciler;
import es.codeurjc.infracture.execution.application.ExecutionSecretLookup;
import es.codeurjc.infracture.execution.application.LogLine;
import es.codeurjc.infracture.execution.application.ResourceUsage;
import es.codeurjc.infracture.execution.application.RuntimeEngine;
import es.codeurjc.infracture.execution.application.RuntimeStatus;
import es.codeurjc.infracture.execution.application.ServiceProbe;
import es.codeurjc.infracture.execution.application.TelemetryCollector;
import es.codeurjc.infracture.execution.domain.Execution;
import es.codeurjc.infracture.execution.persistence.ExecutionRepository;
import es.codeurjc.infracture.project.api.ApiSession;
import es.codeurjc.infracture.shared.TestDatabase;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.config.AutowireCapableBeanFactory;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.ApplicationContext;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@TestPropertySource(locations = "classpath:admin-test.properties", properties = {
        "infracture.execution.reconciler.enabled=false",
        "infracture.execution.cleanup-retry-pause=0s",
        "infracture.execution.events.poll-interval=1h" })
class ExecutionHistoryAndRetentionApiSystemTests {

    private static final String DATABASE = "7c2e4a6b-8d0f-4b1c-9e3a-5f7b9d1c3e5a";
    private static final UUID DATABASE_KEY = UUID.fromString(DATABASE);

    static final TestDatabase testDatabase = TestDatabase.create();

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        testDatabase.register(registry);
    }

    @LocalServerPort
    private int port;

    @Autowired
    private ExecutionReconciler reconciler;

    @Autowired
    private TelemetryCollector telemetry;

    @Autowired
    private EvidenceRetentionService retention;

    @Autowired
    private ExecutionRepository executions;

    @Autowired
    private ApplicationContext context;

    @Autowired
    private AutowireCapableBeanFactory beans;

    @MockitoBean
    private RuntimeEngine engine;

    @MockitoBean
    private ServiceProbe probe;

    @MockitoBean
    private CounterScraper scraper;

    @BeforeEach
    void resetMocks() {
        when(engine.status(any())).thenReturn(new RuntimeStatus(Map.of(
                ORDERS_KEY, ComponentStatus.HEALTHY,
                DATABASE_KEY, ComponentStatus.HEALTHY), null, ComponentStatus.HEALTHY));
        when(engine.logs(any(), any())).thenReturn(List.of());
        when(engine.usage(any())).thenReturn(Map.of());
        when(scraper.scrape(any())).thenReturn(Map.of());
    }

    @Test
    void browsesOwnHistoryKeepsSnapshotImmutableHidesSecretsAndBlocksOtherUsersAndAdmin() {
        ApiSession alice = ApiSession.signUp(port);
        ApiSession bob = ApiSession.signUp(port);
        ApiSession admin = ApiSession.login(port, "admin@example.com", "A secure initial admin 2026!");

        int projectId = alice.write().body("""
                {"name":"Public Lab","description":"Published architecture"}
                """).post("/api/v1/projects").then().statusCode(201).extract().path("id");
        // Make Alice's project PUBLIC to prove public visibility grants no history access.
        alice.write().body("""
                {"visibility":"PUBLIC"}
                """).put("/api/v1/projects/" + projectId + "/visibility").then().statusCode(200);

        int scenarioId = alice.write().body("""
                {"name":"Orders CRUD","description":"Initial scenario"}
                """).post("/api/v1/projects/" + projectId + "/scenarios").then().statusCode(201).extract().path("id");
        String scenarioPath = "/api/v1/projects/" + projectId + "/scenarios/" + scenarioId;

        alice.write().body("""
                {
                  "revision": 1,
                  "components": [
                    {
                      "key": "%s",
                      "templateKey": "http-service",
                      "name": "orders-api",
                      "position": {"x": 80, "y": 120},
                      "profile": "DATABASE_CRUD",
                      "parameters": {"responseDelayMs": 15, "responseJitterMs": 0, "maxConcurrentRequests": 20, "errorRatePercent": 0}
                    },
                    {
                      "key": "%s",
                      "templateKey": "postgresql",
                      "name": "orders-db",
                      "position": {"x": 360, "y": 120},
                      "profile": "DEFAULT",
                      "parameters": {"queryDelayMs": 0}
                    }
                  ],
                  "connections": [
                    {"sourceKey": "%s", "port": "database", "targetKey": "%s"}
                  ]
                }
                """.formatted(ORDERS, DATABASE, ORDERS, DATABASE))
                .put(scenarioPath + "/graph").then().statusCode(200);

        // Run & stop one execution cleanly with a log line and a metric sample.
        when(engine.logs(any(), any())).thenReturn(List.of(
                new LogLine(ORDERS_KEY, Instant.now(), "serving orders")));
        when(engine.usage(any())).thenReturn(Map.of(
                ORDERS_KEY, new ResourceUsage(14.5, 64_000_000L),
                DATABASE_KEY, new ResourceUsage(3.0, 128_000_000L)));
        when(scraper.scrape(any())).thenReturn(Map.of(
                ORDERS_KEY, Map.of("requests", 12.0, "errors", 0.0, "database_queries", 12.0)));

        int executionId = alice.write().body(run(2)).post(scenarioPath + "/executions").then()
                .statusCode(202).extract().path("id");
        reconciler.reconcile(); // STARTING -> RUNNING
        reconciler.reconcile(); // watch -> states & logs
        telemetry.collect();
        alice.write().post(scenarioPath + "/executions/" + executionId + "/stop").then().statusCode(202);
        reconciler.reconcile(); // STOPPING -> RELEASED

        // Compute the derived PostgreSQL password so we can assert it never leaks into any response.
        Execution stored = executions.findById((long) executionId).orElseThrow();
        String derivedSecret = ExecutionSecretLookup.secretsOf(context, stored.getPlan()).iterator().next();

        // Mutate the scenario name, wipe its canvas nodes, and change the HTTP template metadata via Admin.
        alice.write().body("""
                {"name":"Renamed Scenario","description":"Changed"}
                """).put(scenarioPath).then().statusCode(200);
        alice.write().body("""
                {"revision": 2, "components": [], "connections": []}
                """).put(scenarioPath + "/graph").then().statusCode(200);
        admin.write().body("""
                {"name":"Edited HTTP Template","enabled":false}
                """).patch("/api/v1/admin/component-templates/http-service").then().statusCode(200);
        try {
            // Owner history list filters, paginates, and rejects invalid query parameters.
            alice.read().get("/api/v1/executions?scenarioId=" + scenarioId + "&result=COMPLETED&sort=longest")
                    .then().statusCode(200)
                    .body("content", hasSize(1))
                    .body("content[0].id", equalTo(executionId))
                    .body("content[0].projectId", equalTo(projectId))
                    .body("content[0].scenarioId", equalTo(scenarioId))
                    .body("content[0].scenarioName", equalTo("Orders CRUD"))
                    .body("content[0].scenarioRevision", equalTo(2))
                    .body("content[0].outcome", equalTo("COMPLETED"))
                    .body("content[0].durationSeconds", notNullValue());

            alice.read().get("/api/v1/executions?result=INVALID").then()
                    .spec(problem(400, "Invalid result filter: INVALID"));
            alice.read().get("/api/v1/executions?sort=INVALID").then()
                    .spec(problem(400, "Invalid sort option: INVALID"));
            alice.read().get("/api/v1/executions?from=2026-11-21T10:00:00Z&to=2026-11-21T10:00:00Z")
                    .then().spec(problem(400, "from must be before to"));

            // Owner detail keeps the frozen scenario name, components, parameters, connections and no secret.
            String detailJson = alice.read().get(scenarioPath + "/executions/" + executionId).then()
                    .statusCode(200)
                    .body("scenarioName", equalTo("Orders CRUD"))
                    .body("scenarioRevision", equalTo(2))
                    .body("components", hasSize(2))
                    .body("components.find { it.name == 'orders-api' }.profile", equalTo("DATABASE_CRUD"))
                    .body("components.find { it.name == 'orders-api' }.parameters.responseDelayMs", equalTo(15))
                    .body("components.find { it.name == 'orders-api' }.contractVersion", equalTo(2))
                    .body("connections", hasSize(1))
                    .body("connections[0].port", equalTo("database"))
                    .body("evidence.logs.retentionDays", equalTo(7))
                    .body("evidence.logs.expiredAt", nullValue())
                    .body("evidence.events.retentionDays", equalTo(30))
                    .body("evidence.events.expiredAt", nullValue())
                    .body("evidence.metrics.retentionDays", equalTo(30))
                    .body("evidence.metrics.expiredAt", nullValue())
                    .extract().asString();
            assertThat(detailJson).doesNotContain(derivedSecret);

            String eventsJson =
                    alice.read().get(scenarioPath + "/executions/" + executionId + "/event-page?category=EVENTS")
                            .then().statusCode(200)
                            .body("retentionDays", equalTo(30))
                            .body("expiredAt", nullValue())
                            .extract().asString();
            assertThat(eventsJson).doesNotContain(derivedSecret);

            String logsJson =
                    alice.read().get(scenarioPath + "/executions/" + executionId + "/event-page?category=LOGS")
                            .then().statusCode(200)
                            .body("retentionDays", equalTo(7))
                            .body("expiredAt", nullValue())
                            .body("items", hasSize(1))
                            .body("items[0].line", equalTo("serving orders"))
                            .extract().asString();
            assertThat(logsJson).doesNotContain(derivedSecret);

            // Neither Bob nor the Administrator can see Alice's history, even though Alice's project is PUBLIC.
            for (ApiSession other : List.of(bob, admin)) {
                other.read().get("/api/v1/executions").then().statusCode(200).body("content", empty());
                other.read().get(scenarioPath + "/executions/" + executionId).then().statusCode(404);
                other.read().get(scenarioPath + "/executions/" + executionId + "/event-page").then().statusCode(404);
                other.read().get(scenarioPath + "/executions/" + executionId + "/metrics").then().statusCode(404);
            }
        } finally {
            admin.write().body("""
                    {"name":"HTTP Service","enabled":true}
                    """).patch("/api/v1/admin/component-templates/http-service").then().statusCode(200);
        }
    }

    @Test
    void expiresLogsAtSevenDaysEventsAndMetricsAtThirtyDaysAndResetsExpiredSseCursor() {
        ApiSession alice = ApiSession.signUp(port);
        String scenarioPath = ExecutionApiSystemTests.statelessScenario(alice);

        when(engine.status(any())).thenReturn(ExecutionApiSystemTests.ORDERS_HEALTHY);
        when(engine.logs(any(), any())).thenReturn(List.of(
                new LogLine(ORDERS_KEY, Instant.now(), "orders listening on 8080")));
        when(engine.usage(any())).thenReturn(Map.of(ORDERS_KEY, new ResourceUsage(0.0, 32_000_000L)));
        when(scraper.scrape(any())).thenReturn(Map.of(ORDERS_KEY, Map.of("requests", 0.0, "errors", 0.0)));

        int executionId = alice.write().body(run(2)).post(scenarioPath + "/executions").then()
                .statusCode(202).extract().path("id");
        reconciler.reconcile();
        reconciler.reconcile();
        telemetry.collect();
        alice.write().post(scenarioPath + "/executions/" + executionId + "/stop").then().statusCode(202);
        reconciler.reconcile();

        Execution released = executions.findById((long) executionId).orElseThrow();
        Instant releasedAt = released.getReleasedAt();
        assertThat(releasedAt).isNotNull();

        Number firstEventId = alice.read()
                .get(scenarioPath + "/executions/" + executionId + "/event-page?category=EVENTS")
                .then().statusCode(200).extract().path("items[0].id");
        assertThat(firstEventId).isNotNull();

        // Purge at +7 days: logs expire, events and metrics stay available.
        retention.purge(releasedAt.plus(Duration.ofDays(7)));
        alice.read().get(scenarioPath + "/executions/" + executionId).then().statusCode(200)
                .body("evidence.logs.expiredAt", notNullValue())
                .body("evidence.events.expiredAt", nullValue())
                .body("evidence.metrics.expiredAt", nullValue());
        alice.read().get(scenarioPath + "/executions/" + executionId + "/event-page?category=LOGS")
                .then().statusCode(200)
                .body("items", empty())
                .body("expiredAt", notNullValue())
                .body("retentionDays", equalTo(7));
        alice.read().get(scenarioPath + "/executions/" + executionId + "/event-page?category=EVENTS")
                .then().statusCode(200)
                .body("expiredAt", nullValue());
        alice.read().get(scenarioPath + "/executions/" + executionId + "/metrics")
                .then().statusCode(200)
                .body("samples", hasSize(1))
                .body("samples[0].cpuPercent", equalTo(0.0f));

        // Purge at +30 days: events and metrics expire too, while summary and snapshot survive.
        retention.purge(releasedAt.plus(Duration.ofDays(30)));
        alice.read().get(scenarioPath + "/executions/" + executionId).then().statusCode(200)
                .body("outcome", equalTo("COMPLETED"))
                .body("components.name", contains("orders-api"))
                .body("evidence.logs.expiredAt", notNullValue())
                .body("evidence.events.expiredAt", notNullValue())
                .body("evidence.metrics.expiredAt", notNullValue());
        alice.read().get(scenarioPath + "/executions/" + executionId + "/metrics")
                .then().statusCode(200)
                .body("samples", empty())
                .body("components", hasSize(1));

        // Reconnecting SSE with a purged cursor emits a reset with the current ExecutionDTO (including evidence).
        String sseBody = alice.read()
                .get(scenarioPath + "/executions/" + executionId + "/events?after=" + firstEventId.longValue())
                .then().statusCode(200)
                .extract().asString();
        assertThat(sseBody).contains("event:reset");
        assertThat(sseBody).contains("\"outcome\":\"COMPLETED\"");
        assertThat(sseBody).contains("\"expiredAt\":");
    }

    @Test
    void recordsRestartInterruptedExecutionInHistoryAndPreservesItsFrozenSnapshot() {
        ApiSession alice = ApiSession.signUp(port);
        int projectId = alice.write().body("""
                {"name":"Restart Lab","description":""}
                """).post("/api/v1/projects").then().statusCode(201).extract().path("id");
        int scenarioId = alice.write().body("""
                {"name":"Restart Flow","description":""}
                """).post("/api/v1/projects/" + projectId + "/scenarios").then().statusCode(201).extract().path("id");
        String scenarioPath = "/api/v1/projects/" + projectId + "/scenarios/" + scenarioId;
        alice.write().body("""
                {
                  "revision": 1,
                  "components": [
                    {
                      "key": "%s",
                      "templateKey": "http-service",
                      "name": "orders-api",
                      "position": {"x": 0, "y": 0},
                      "profile": "DATABASE_CRUD",
                      "parameters": {"responseDelayMs": 5, "responseJitterMs": 0, "maxConcurrentRequests": 20, "errorRatePercent": 0}
                    },
                    {
                      "key": "%s",
                      "templateKey": "postgresql",
                      "name": "orders-db",
                      "position": {"x": 200, "y": 0},
                      "profile": "DEFAULT",
                      "parameters": {"queryDelayMs": 0}
                    }
                  ],
                  "connections": [
                    {"sourceKey": "%s", "port": "database", "targetKey": "%s"}
                  ]
                }
                """.formatted(ORDERS, DATABASE, ORDERS, DATABASE))
                .put(scenarioPath + "/graph").then().statusCode(200);

        int executionId = alice.write().body(run(2)).post(scenarioPath + "/executions").then()
                .statusCode(202).extract().path("id");
        reconciler.reconcile(); // STARTING -> RUNNING

        // A new reconciler plays the backend process returning after a restart.
        ExecutionReconciler restarted = beans.createBean(ExecutionReconciler.class);
        restarted.reconcile(); // marks INTERRUPTION, cleans up and releases

        alice.read().get("/api/v1/executions?result=INTERRUPTED")
                .then().statusCode(200)
                .body("content", hasSize(1))
                .body("content[0].id", equalTo(executionId))
                .body("content[0].outcome", equalTo("INTERRUPTED"))
                .body("content[0].interruptedAt", notNullValue())
                .body("content[0].interruptedPhase", equalTo("RUNNING"));

        alice.read().get(scenarioPath + "/executions/" + executionId)
                .then().statusCode(200)
                .body("outcome", equalTo("INTERRUPTED"))
                .body("interruptedAt", notNullValue())
                .body("interruptedPhase", equalTo("RUNNING"))
                .body("components", hasSize(2))
                .body("connections", hasSize(1))
                .body("connections[0].port", equalTo("database"));
    }
}
