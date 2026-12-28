package es.codeurjc.infracture.execution.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doNothing;
import static org.mockito.Mockito.when;

import es.codeurjc.infracture.execution.application.ComponentStatus;
import es.codeurjc.infracture.execution.application.RuntimeEngine;
import es.codeurjc.infracture.execution.application.RuntimeEngineException;
import es.codeurjc.infracture.execution.application.RuntimeStatus;
import es.codeurjc.infracture.execution.application.ServiceProbe;
import es.codeurjc.infracture.project.api.ApiSession;
import es.codeurjc.infracture.project.application.DeletionService;
import es.codeurjc.infracture.shared.TestDatabase;
import es.codeurjc.infracture.shared.storage.ObjectStorage;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.BooleanSupplier;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;

// 60 s active and idle intervals ensure every <5 s transition had to come from a wake-up notice.
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@TestPropertySource(locations = "classpath:admin-test.properties", properties = {
        "infracture.execution.reconciler.enabled=true",
        "infracture.execution.reconcile-interval=60s",
        "infracture.execution.idle-review-interval=60s",
        "infracture.deletion.review-interval=60s",
        "infracture.deletion.idle-review-interval=60s" })
class WakeUpApiSystemTests {

    private static final String NODE = "3f0c8a1e-5b7d-4c2a-9f1e-2d6b8a4c7e10";
    private static final UUID NODE_KEY = UUID.fromString(NODE);

    static final TestDatabase testDatabase = TestDatabase.create();

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        testDatabase.register(registry);
    }

    @LocalServerPort
    private int port;

    @Autowired
    private JdbcTemplate jdbc;

    @MockitoBean
    private RuntimeEngine engine;

    @MockitoBean
    private ServiceProbe probe;

    @MockitoBean
    private ObjectStorage storage;

    @MockitoSpyBean
    private DeletionService deletionService;

    private final AtomicBoolean failDown = new AtomicBoolean(false);
    private final AtomicReference<CountDownLatch> holdDownUntil = new AtomicReference<>();
    private final AtomicReference<CountDownLatch> deletionSawReserved = new AtomicReference<>();

    @BeforeEach
    void setUp() {
        failDown.set(false);
        holdDownUntil.set(null);
        deletionSawReserved.set(null);
        when(engine.status(any())).thenReturn(new RuntimeStatus(Map.of(NODE_KEY, ComponentStatus.HEALTHY), null));
        when(engine.logs(any(), any())).thenReturn(List.of());
        when(engine.usage(any())).thenReturn(Map.of());
        when(probe.get(any())).thenReturn(null);
        doNothing().when(engine).up(any(), any());
        doAnswer(invocation -> {
            CountDownLatch gate = holdDownUntil.get();
            if (gate != null && !gate.await(5, TimeUnit.SECONDS)) {
                throw new AssertionError("Deletion loop did not run its initial reserved pass in time");
            }
            if (failDown.get()) {
                throw new RuntimeEngineException("volume in use");
            }
            return null;
        }).when(engine).down(any());
        doAnswer(invocation -> {
            boolean actionable = (boolean) invocation.callRealMethod();
            CountDownLatch latch = deletionSawReserved.get();
            if (latch != null && actionable) {
                latch.countDown();
            }
            return actionable;
        }).when(deletionService).completePending();
        jdbc.update("DELETE FROM executions");
        jdbc.update("UPDATE projects SET cover_scenario_id = NULL, cover_image_key = NULL");
        jdbc.update("DELETE FROM scenarios");
        jdbc.update("DELETE FROM projects");
        jdbc.update("DELETE FROM users WHERE role <> 'ADMIN'");
    }

    @Test
    void runAndStopReactImmediatelyWithoutWaitingForPeriodicReview() throws Exception {
        ApiSession session = ApiSession.signUp(port);
        long projectId = createProject(session, "Wake Lab");
        long scenarioId = createStatelessScenario(session, projectId, "Stateless");

        long executionId = session.write().body(Map.of("revision", 2))
                .post("/api/v1/projects/{projectId}/scenarios/{scenarioId}/executions", projectId, scenarioId)
                .then().statusCode(202).extract().jsonPath().getLong("id");

        awaitUntil(() -> "RUNNING".equals(currentPhase(session, projectId, scenarioId, executionId)),
                Duration.ofSeconds(5));

        session.write().post("/api/v1/projects/{projectId}/scenarios/{scenarioId}/executions/{executionId}/stop",
                projectId, scenarioId, executionId)
                .then().statusCode(202);

        awaitUntil(() -> "RELEASED".equals(currentPhase(session, projectId, scenarioId, executionId)),
                Duration.ofSeconds(5));
        String outcome = session.read()
                .get("/api/v1/projects/{projectId}/scenarios/{scenarioId}/executions/{executionId}",
                        projectId, scenarioId, executionId)
                .then().statusCode(200).extract().jsonPath().getString("outcome");
        assertThat(outcome).isEqualTo("COMPLETED");
    }

    @Test
    void deletingARunningScenarioStopsAndFinishesImmediatelyUponRelease() throws Exception {
        ApiSession session = ApiSession.signUp(port);
        long projectId = createProject(session, "Delete Wake Lab");
        long scenarioId = createStatelessScenario(session, projectId, "To Delete");

        long executionId = session.write().body(Map.of("revision", 2))
                .post("/api/v1/projects/{projectId}/scenarios/{scenarioId}/executions", projectId, scenarioId)
                .then().statusCode(202).extract().jsonPath().getLong("id");

        awaitUntil(() -> "RUNNING".equals(currentPhase(session, projectId, scenarioId, executionId)),
                Duration.ofSeconds(5));

        // Hold down() until the deletion loop finishes its reserved pass and sleeps for 60 s.
        CountDownLatch reservedPassDone = new CountDownLatch(1);
        deletionSawReserved.set(reservedPassDone);
        holdDownUntil.set(reservedPassDone);

        session.write().delete("/api/v1/projects/{projectId}/scenarios/{scenarioId}", projectId, scenarioId)
                .then().statusCode(202);

        assertThat(reservedPassDone.await(5, TimeUnit.SECONDS)).isTrue();
        awaitUntil(() -> jdbc.queryForObject("SELECT COUNT(*) FROM scenarios WHERE id = ?", Integer.class,
                scenarioId) == 0, Duration.ofSeconds(5));
        assertThat(session.read().get("/api/v1/projects/{projectId}/scenarios/deletions", projectId)
                .then().statusCode(200).extract().jsonPath().getList("$")).isEmpty();
    }

    @Test
    void retryCleanupAfterExhaustedRetriesWakesImmediatelyOverHttp() throws Exception {
        ApiSession session = ApiSession.signUp(port);
        long projectId = createProject(session, "Retry HTTP Lab");
        long scenarioId = createStatelessScenario(session, projectId, "Stateless");

        long executionId = session.write().body(Map.of("revision", 2))
                .post("/api/v1/projects/{projectId}/scenarios/{scenarioId}/executions", projectId, scenarioId)
                .then().statusCode(202).extract().jsonPath().getLong("id");
        awaitUntil(() -> "RUNNING".equals(currentPhase(session, projectId, scenarioId, executionId)),
                Duration.ofSeconds(5));

        failDown.set(true);
        session.write().post("/api/v1/projects/{projectId}/scenarios/{scenarioId}/executions/{executionId}/stop",
                projectId, scenarioId, executionId)
                .then().statusCode(202);
        awaitUntil(() -> cleanupFailures(session, projectId, scenarioId, executionId) == 1, Duration.ofSeconds(5));

        jdbc.update("UPDATE executions SET cleanup_failures = 3 WHERE id = ?", executionId);
        failDown.set(false);

        session.write().post("/api/v1/projects/{projectId}/scenarios/{scenarioId}/executions/{executionId}/stop",
                projectId, scenarioId, executionId)
                .then().statusCode(202);

        awaitUntil(() -> "RELEASED".equals(currentPhase(session, projectId, scenarioId, executionId)),
                Duration.ofSeconds(5));
    }

    private long createProject(ApiSession session, String name) {
        return session.write().body(Map.of("name", name))
                .post("/api/v1/projects").then().statusCode(201).extract().jsonPath().getLong("id");
    }

    private long createStatelessScenario(ApiSession session, long projectId, String name) {
        long scenarioId = session.write().body(Map.of("name", name))
                .post("/api/v1/projects/{projectId}/scenarios", projectId)
                .then().statusCode(201).extract().jsonPath().getLong("id");
        session.write().body(Map.of(
                "revision", 1,
                "components", List.of(Map.of(
                        "key", NODE,
                        "templateKey", "http-service",
                        "name", "orders-api",
                        "position", Map.of("x", 0, "y", 0),
                        "profile", "STATELESS",
                        "parameters", Map.of("responseDelayMs", 0, "responseJitterMs", 0,
                                "maxConcurrentRequests", 20, "errorRatePercent", 0))),
                "connections", List.of()))
                .put("/api/v1/projects/{projectId}/scenarios/{scenarioId}/graph", projectId, scenarioId)
                .then().statusCode(200);
        return scenarioId;
    }

    private String currentPhase(ApiSession session, long projectId, long scenarioId, long executionId) {
        return session.read().get("/api/v1/projects/{projectId}/scenarios/{scenarioId}/executions/{executionId}",
                projectId, scenarioId, executionId)
                .then().statusCode(200).extract().jsonPath().getString("phase");
    }

    private int cleanupFailures(ApiSession session, long projectId, long scenarioId, long executionId) {
        return session.read().get("/api/v1/projects/{projectId}/scenarios/{scenarioId}/executions/{executionId}",
                projectId, scenarioId, executionId)
                .then().statusCode(200).extract().jsonPath().getInt("cleanupFailures");
    }

    private static void awaitUntil(BooleanSupplier condition, Duration timeout) throws InterruptedException {
        Instant deadline = Instant.now().plus(timeout);
        while (!condition.getAsBoolean()) {
            assertThat(Instant.now()).isBefore(deadline);
            Thread.sleep(30);
        }
    }
}
