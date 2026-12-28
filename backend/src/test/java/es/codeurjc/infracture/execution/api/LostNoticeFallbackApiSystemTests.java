package es.codeurjc.infracture.execution.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doNothing;
import static org.mockito.Mockito.when;

import es.codeurjc.infracture.execution.application.ComponentStatus;
import es.codeurjc.infracture.execution.application.RuntimeEngine;
import es.codeurjc.infracture.execution.application.RuntimeStatus;
import es.codeurjc.infracture.execution.application.ServiceProbe;
import es.codeurjc.infracture.project.api.ApiSession;
import es.codeurjc.infracture.shared.TestDatabase;
import es.codeurjc.infracture.shared.storage.ObjectStorage;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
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

@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@TestPropertySource(locations = "classpath:admin-test.properties", properties = {
        "infracture.execution.reconciler.enabled=true",
        "infracture.execution.reconcile-interval=60s",
        "infracture.execution.idle-review-interval=200ms",
        "infracture.deletion.review-interval=60s",
        "infracture.deletion.idle-review-interval=200ms" })
class LostNoticeFallbackApiSystemTests {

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

    @BeforeEach
    void setUp() {
        when(engine.status(any())).thenReturn(new RuntimeStatus(Map.of(NODE_KEY, ComponentStatus.HEALTHY), null));
        when(engine.logs(any(), any())).thenReturn(List.of());
        when(engine.usage(any())).thenReturn(Map.of());
        when(probe.get(any())).thenReturn(null);
        doNothing().when(engine).up(any(), any());
        doNothing().when(engine).down(any());
        jdbc.update("DELETE FROM executions");
        jdbc.update("UPDATE projects SET cover_scenario_id = NULL, cover_image_key = NULL");
        jdbc.update("DELETE FROM scenarios");
        jdbc.update("DELETE FROM projects");
        jdbc.update("DELETE FROM users WHERE role <> 'ADMIN'");
    }

    @Test
    void recoversAReservedExecutionWrittenDirectlyInSqlWithoutAnyNotice() throws Exception {
        ApiSession session = ApiSession.signUp(port);
        long projectId = createProject(session, "Fallback Lab");
        long scenarioId = createStatelessScenario(session, projectId, "Stateless");

        long templateExecId = session.write().body(Map.of("revision", 2))
                .post("/api/v1/projects/{projectId}/scenarios/{scenarioId}/executions", projectId, scenarioId)
                .then().statusCode(202).extract().jsonPath().getLong("id");
        awaitUntil(() -> "RUNNING".equals(phaseOf(session, projectId, scenarioId, templateExecId)),
                Duration.ofSeconds(5));
        session.write().post("/api/v1/projects/{projectId}/scenarios/{scenarioId}/executions/{executionId}/stop",
                projectId, scenarioId, templateExecId).then().statusCode(202);
        awaitUntil(() -> "RELEASED".equals(phaseOf(session, projectId, scenarioId, templateExecId)),
                Duration.ofSeconds(5));

        Long sqlExecutionId = jdbc.queryForObject("""
                INSERT INTO executions (scenario_id, scenario_revision, scenario_name, phase, plan,
                                        created_at, updated_at)
                SELECT scenario_id, scenario_revision, scenario_name, 'RESERVED', plan, NOW(), NOW()
                FROM executions WHERE id = ?
                RETURNING id
                """, Long.class, templateExecId);
        jdbc.update("""
                INSERT INTO executed_components (execution_id, component_key, name, type, profile,
                                                 parameters, contract_version)
                SELECT ?, component_key, name, type, profile, parameters, contract_version
                FROM executed_components WHERE execution_id = ?
                """, sqlExecutionId, templateExecId);

        awaitUntil(() -> "RUNNING".equals(phaseOf(session, projectId, scenarioId, sqlExecutionId)),
                Duration.ofSeconds(5));

        session.write().post("/api/v1/projects/{projectId}/scenarios/{scenarioId}/executions/{executionId}/stop",
                projectId, scenarioId, sqlExecutionId).then().statusCode(202);
        awaitUntil(() -> "RELEASED".equals(phaseOf(session, projectId, scenarioId, sqlExecutionId)),
                Duration.ofSeconds(5));
    }

    @Test
    void finishesAScenarioDeletionMarkedDirectlyInSqlWithoutAnyNotice() throws Exception {
        ApiSession session = ApiSession.signUp(port);
        long projectId = createProject(session, "Fallback Delete Lab");
        long scenarioId = createStatelessScenario(session, projectId, "Orphaned");

        // Clear the cover FK before marking the scenario directly in SQL without an event.
        jdbc.update("UPDATE projects SET cover_scenario_id = NULL, cover_image_key = NULL WHERE id = ?", projectId);
        jdbc.update("UPDATE scenarios SET deletion_requested_at = NOW() WHERE id = ?", scenarioId);

        awaitUntil(() -> jdbc.queryForObject("SELECT COUNT(*) FROM scenarios WHERE id = ?", Integer.class,
                scenarioId) == 0, Duration.ofSeconds(5));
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

    private String phaseOf(ApiSession session, long projectId, long scenarioId, long executionId) {
        return session.read().get("/api/v1/projects/{projectId}/scenarios/{scenarioId}/executions/{executionId}",
                projectId, scenarioId, executionId)
                .then().statusCode(200).extract().jsonPath().getString("phase");
    }

    private static void awaitUntil(BooleanSupplier condition, Duration timeout) throws InterruptedException {
        Instant deadline = Instant.now().plus(timeout);
        while (!condition.getAsBoolean()) {
            assertThat(Instant.now()).isBefore(deadline);
            Thread.sleep(30);
        }
    }
}
