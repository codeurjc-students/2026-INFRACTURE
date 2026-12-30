package es.codeurjc.infracture.execution.api;

import static io.restassured.RestAssured.given;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.equalTo;

import es.codeurjc.infracture.execution.application.ComponentStatus;
import es.codeurjc.infracture.execution.application.ExecutionReconciler;
import es.codeurjc.infracture.execution.application.PlanCompiler;
import es.codeurjc.infracture.execution.application.RuntimeEngine;
import es.codeurjc.infracture.execution.application.ServiceProbe;
import es.codeurjc.infracture.execution.domain.ExecutionPlan;
import es.codeurjc.infracture.execution.persistence.ExecutionRepository;
import es.codeurjc.infracture.execution.persistence.FaultActionRepository;
import es.codeurjc.infracture.project.api.ApiSession;
import es.codeurjc.infracture.project.persistence.ProjectRepository;
import es.codeurjc.infracture.project.persistence.ScenarioRepository;
import es.codeurjc.infracture.shared.TestDatabase;
import io.restassured.path.json.JsonPath;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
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

// Drives the real fault REST API against the real ComposeRuntimeEngine and real Docker containers across
// all six component types, including Load Balancer and workload target, multi-fault isolation and permissions.
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@TestPropertySource(locations = "classpath:admin-test.properties", properties = {
        "infracture.execution.reconciler.enabled=false",
        "infracture.execution.cleanup-retry-pause=0s",
        "infracture.execution.events.poll-interval=1h" })
class FaultApiSystemTests {

    private static final String LB = "11111111-1111-4111-8111-111111111111";
    private static final String API = "22222222-2222-4222-8222-222222222222";
    private static final String DB = "33333333-3333-4333-8333-333333333333";
    private static final String CACHE = "44444444-4444-4444-8444-444444444444";
    private static final String BROKER = "55555555-5555-4555-8555-555555555555";
    private static final String WORKER = "66666666-6666-4666-8666-666666666666";

    static final TestDatabase testDatabase = TestDatabase.create();

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        testDatabase.register(registry);
    }

    @LocalServerPort
    private int port;

    @Autowired
    private FaultActionRepository faults;

    @Autowired
    private ExecutionRepository executions;

    @Autowired
    private ScenarioRepository scenarios;

    @Autowired
    private ProjectRepository projects;

    @Autowired
    private ExecutionReconciler reconciler;

    @Autowired
    private RuntimeEngine engine;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @MockitoBean
    private ServiceProbe probe;

    private final List<ExecutionPlan> startedPlans = new ArrayList<>();

    @BeforeEach
    void clearBefore() {
        clearDatabase();
    }

    @AfterEach
    void cleanupDockerAndDatabase() {
        for (ExecutionPlan plan : startedPlans) {
            try {
                engine.down(plan);
            } catch (RuntimeException _) {
                // Best-effort cleanup so a failing assertion never leaks containers, networks or volumes.
            }
        }
        startedPlans.clear();
        clearDatabase();
    }

    private void clearDatabase() {
        faults.deleteAllInBatch();
        executions.deleteAllInBatch();
        jdbcTemplate.update("UPDATE projects SET cover_scenario_id = NULL, cover_image_key = NULL");
        scenarios.deleteAllInBatch();
        projects.deleteAllInBatch();
    }

    @Test
    void stopsAndStartsAllSixTypesPreservesIsolationEnforcesPermissionsAndCleansUpOnStop() throws Exception {
        ApiSession owner = ApiSession.signUp(port);
        ApiSession other = ApiSession.signUp(port);
        ApiSession admin = ApiSession.login(port, "admin@example.com", "A secure initial admin 2026!");

        String scenario = createScenario(owner, "Six-type fault lab");
        owner.write().body(sixTypeGraph()).put(scenario + "/graph").then().statusCode(200);

        JsonPath reserved = owner.write().body("{\"revision\":2}").post(scenario + "/executions")
                .then().statusCode(202)
                .extract().jsonPath();
        long executionId = reserved.getLong("id");
        String execUrl = scenario + "/executions/" + executionId;
        ExecutionPlan plan = executions.findById(executionId).orElseThrow().getPlan();
        startedPlans.add(plan);

        // Start all six components + k6 workload on real Docker.
        reconciler.reconcile();
        owner.read().get(execUrl).then().statusCode(200).body("phase", equalTo("RUNNING"));

        // Permissions: unauthenticated visitor (401 with CSRF), foreign account (404), administrator (404).
        io.restassured.filter.cookie.CookieFilter visitorCookies = new io.restassured.filter.cookie.CookieFilter();
        given().port(port).filter(visitorCookies).get("/api/v1/auth/csrf").then().statusCode(204);
        String visitorCsrf = visitorCookies.getCookieStore().getCookies().stream()
                .filter(c -> c.getName().equals("XSRF-TOKEN")).findFirst().orElseThrow().getValue();
        given().port(port).filter(visitorCookies)
                .header("X-XSRF-TOKEN", visitorCsrf)
                .contentType("application/json")
                .body(stopRequest(DB))
                .post(execUrl + "/faults")
                .then().statusCode(401);
        other.write().body(stopRequest(DB)).post(execUrl + "/faults").then().statusCode(404);
        admin.write().body(stopRequest(DB)).post(execUrl + "/faults").then().statusCode(404);

        // Simultaneous faults on DB and API: verify starting API does NOT start DB (depends_on isolation).
        String dbContainerBefore = containerId(plan, DB);
        String apiContainerBefore = containerId(plan, API);

        long dbFaultId = owner.write().body(stopRequest(DB)).post(execUrl + "/faults")
                .then().statusCode(202)
                .body("status", equalTo("PENDING"))
                .body("kind", equalTo("STOP"))
                .body("target.kind", equalTo("COMPONENT"))
                .body("target.key", equalTo(DB))
                .extract().jsonPath().getLong("id");
        // Duplicate open fault on the same component is rejected with 409 Conflict.
        owner.write().body(stopRequest(DB)).post(execUrl + "/faults").then().statusCode(409);
        // Foreign user and admin get 404 on /end too.
        other.write().post(execUrl + "/faults/" + dbFaultId + "/end").then().statusCode(404);
        admin.write().post(execUrl + "/faults/" + dbFaultId + "/end").then().statusCode(404);

        long apiFaultId = owner.write().body(stopRequest(API)).post(execUrl + "/faults")
                .then().statusCode(202)
                .extract().jsonPath().getLong("id");

        reconciler.reconcile();
        assertThat(engine.componentStatus(plan, UUID.fromString(DB))).isEqualTo(ComponentStatus.EXITED);
        assertThat(engine.componentStatus(plan, UUID.fromString(API))).isEqualTo(ComponentStatus.EXITED);
        owner.read().get(execUrl).then().statusCode(200)
                .body("phase", equalTo("RUNNING"))
                .body("stopCause", equalTo(null));

        // End ONLY API fault -> DB must remain EXITED and its fault still ACTIVE.
        owner.write().post(execUrl + "/faults/" + apiFaultId + "/end").then().statusCode(202)
                .body("status", equalTo("REVERTING"));
        reconciler.reconcile();
        assertThat(engine.componentStatus(plan, UUID.fromString(DB))).isEqualTo(ComponentStatus.EXITED);
        assertThat(containerId(plan, API)).isEqualTo(apiContainerBefore);
        JsonPath afterApiEnd = owner.read().get(execUrl).then().statusCode(200).extract().jsonPath();
        assertThat(afterApiEnd.getString("faults.find { it.id == " + dbFaultId + " }.status")).isEqualTo("ACTIVE");
        assertThat(afterApiEnd.getString("faults.find { it.id == " + apiFaultId + " }.status")).isEqualTo("ENDED");
        assertThat(afterApiEnd.getObject("recoverySecondsLeft", Long.class)).isNull();

        // End DB fault -> both DB and API recover on the same container IDs and close the recovery window.
        owner.write().post(execUrl + "/faults/" + dbFaultId + "/end").then().statusCode(202);
        reconciler.reconcile();
        assertThat(containerId(plan, DB)).isEqualTo(dbContainerBefore);
        // API may have exited if it started while DB was still down; if so, stop+start API (M1) recovers it.
        waitUntilHealthy(plan, UUID.fromString(DB));
        if (engine.componentStatus(plan, UUID.fromString(API)) == ComponentStatus.EXITED) {
            long retryApi = owner.write().body(stopRequest(API)).post(execUrl + "/faults")
                    .then().statusCode(202).extract().jsonPath().getLong("id");
            reconciler.reconcile();
            owner.write().post(execUrl + "/faults/" + retryApi + "/end").then().statusCode(202);
            reconciler.reconcile();
        }
        waitUntilHealthy(plan, UUID.fromString(API));
        reconciler.reconcile();
        owner.read().get(execUrl).then().statusCode(200)
                .body("phase", equalTo("RUNNING"))
                .body("recoverySecondsLeft", equalTo(null));

        // Stop & start the remaining four types: Load Balancer (workload target), Redis, RabbitMQ and Worker.
        for (String key : List.of(LB, CACHE, BROKER, WORKER)) {
            String beforeId = containerId(plan, key);
            long faultId = owner.write().body(stopRequest(key)).post(execUrl + "/faults")
                    .then().statusCode(202).extract().jsonPath().getLong("id");
            reconciler.reconcile();
            assertThat(engine.componentStatus(plan, UUID.fromString(key))).isEqualTo(ComponentStatus.EXITED);

            owner.write().post(execUrl + "/faults/" + faultId + "/end").then().statusCode(202);
            reconciler.reconcile();
            assertThat(containerId(plan, key)).isEqualTo(beforeId);
            waitUntilHealthy(plan, UUID.fromString(key));
            reconciler.reconcile();
            owner.read().get(execUrl).then().statusCode(200)
                    .body("phase", equalTo("RUNNING"))
                    .body("recoverySecondsLeft", equalTo(null));
        }

        // Verify FAULT event envelope in event-page keeps kind=EVENT and type=FAULT without collisions.
        JsonPath eventPage = owner.read().get(execUrl + "/event-page?category=EVENTS&limit=200")
                .then().statusCode(200).extract().jsonPath();
        List<Map<String, Object>> faultEvents = eventPage.getList("items.findAll { it.type == 'FAULT' }");
        assertThat(faultEvents).isNotEmpty();
        assertThat(faultEvents).allSatisfy(item -> {
            assertThat(item).containsEntry("kind", "EVENT");
            assertThat(item).containsEntry("faultKind", "STOP");
            assertThat(item).containsKey("faultStatus");
            assertThat(item).doesNotContainKey("status");
        });

        // Stop execution while a fault is active -> closes fault as ENDED, finishes COMPLETED, removes all resources.
        long activeAtStop = owner.write().body(stopRequest(CACHE)).post(execUrl + "/faults")
                .then().statusCode(202).extract().jsonPath().getLong("id");
        reconciler.reconcile();
        owner.write().post(execUrl + "/stop").then().statusCode(202);
        reconciler.reconcile();

        JsonPath released = owner.read().get(execUrl).then().statusCode(200)
                .body("phase", equalTo("RELEASED"))
                .body("outcome", equalTo("COMPLETED"))
                .extract().jsonPath();
        assertThat(released.getString("faults.find { it.id == " + activeAtStop + " }.status")).isEqualTo("ENDED");
        assertThat(dockerResourceCount("container", plan.labels())).isZero();
        assertThat(dockerResourceCount("network", plan.labels())).isZero();
        assertThat(dockerResourceCount("volume", plan.labels())).isZero();
    }

    private void waitUntilHealthy(ExecutionPlan plan, UUID key) throws InterruptedException {
        Instant deadline = Instant.now().plusSeconds(45);
        while (Instant.now().isBefore(deadline)) {
            if (engine.componentStatus(plan, key) == ComponentStatus.HEALTHY) {
                return;
            }
            Thread.sleep(500);
        }
        assertThat(engine.componentStatus(plan, key)).isEqualTo(ComponentStatus.HEALTHY);
    }

    private String createScenario(ApiSession session, String name) {
        long projectId = session.write().body("{\"name\":\"%s\",\"description\":\"\"}".formatted(name))
                .post("/api/v1/projects").then().statusCode(201).extract().jsonPath().getLong("id");
        long scenarioId = session.write().body("{\"name\":\"%s\",\"description\":\"\"}".formatted(name))
                .post("/api/v1/projects/" + projectId + "/scenarios").then().statusCode(201)
                .extract().jsonPath().getLong("id");
        return "/api/v1/projects/" + projectId + "/scenarios/" + scenarioId;
    }

    private static String stopRequest(String componentKey) {
        return """
                {"kind":"STOP","target":{"kind":"COMPONENT","key":"%s"}}
                """.formatted(componentKey);
    }

    private static String sixTypeGraph() {
        return """
                {
                  "revision": 1,
                  "components": [
                    {"key":"%s","templateKey":"load-balancer","name":"edge-lb","position":{"x":0,"y":0},"profile":"ROUND_ROBIN","parameters":{"healthCheckIntervalMs":1000,"unhealthyThreshold":2,"healthyThreshold":1}},
                    {"key":"%s","templateKey":"http-service","name":"orders-api","position":{"x":240,"y":0},"profile":"DATABASE_CRUD","parameters":{"responseDelayMs":0,"responseJitterMs":0,"maxConcurrentRequests":20,"errorRatePercent":0}},
                    {"key":"%s","templateKey":"postgresql","name":"orders-db","position":{"x":480,"y":0},"profile":"DEFAULT","parameters":{"queryDelayMs":0}},
                    {"key":"%s","templateKey":"redis","name":"cache-redis","position":{"x":480,"y":180},"profile":"DEFAULT","parameters":{}},
                    {"key":"%s","templateKey":"rabbitmq","name":"orders-queue","position":{"x":240,"y":180},"profile":"DEFAULT","parameters":{}},
                    {"key":"%s","templateKey":"worker","name":"orders-worker","position":{"x":0,"y":180},"profile":"CONSUMER","parameters":{"processingMs":50,"concurrency":1,"failurePercent":0,"maxAttempts":2}}
                  ],
                  "connections": [
                    {"sourceKey":"%s","port":"backends","targetKey":"%s"},
                    {"sourceKey":"%s","port":"database","targetKey":"%s"},
                    {"sourceKey":"%s","port":"queue","targetKey":"%s"}
                  ],
                  "workload": {
                    "targetKey": "%s",
                    "profile": "CONSTANT_HTTP",
                    "parameters": {"requestsPerSecond": 2, "virtualUsers": 1, "durationSeconds": 60},
                    "seed": 42
                  }
                }
                """.formatted(LB, API, DB, CACHE, BROKER, WORKER, LB, API, API, DB, WORKER, BROKER, LB);
    }

    private static String containerId(ExecutionPlan plan, String componentKey)
            throws IOException, InterruptedException {
        List<String> cmd = new ArrayList<>(List.of("docker", "container", "ls", "-q", "--all"));
        plan.labels().forEach((k, v) -> {
            cmd.add("--filter");
            cmd.add("label=" + k + "=" + v);
        });
        cmd.add("--filter");
        cmd.add("label=" + PlanCompiler.COMPONENT_LABEL + "=" + componentKey);
        String out = runDocker(cmd).strip();
        assertThat(out).isNotBlank();
        return out.split("\\R")[0].strip();
    }

    private static int dockerResourceCount(String kind, Map<String, String> labels)
            throws IOException, InterruptedException {
        List<String> cmd = new ArrayList<>(List.of("docker", kind, "ls", "-q"));
        if ("container".equals(kind)) {
            cmd.add("--all");
        }
        labels.forEach((k, v) -> {
            cmd.add("--filter");
            cmd.add("label=" + k + "=" + v);
        });
        String out = runDocker(cmd).strip();
        return out.isBlank() ? 0 : out.split("\\R").length;
    }

    private static String runDocker(List<String> cmd) throws IOException, InterruptedException {
        Process process = new ProcessBuilder(cmd).redirectErrorStream(true).start();
        String output = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        assertThat(process.waitFor()).as("Command %s failed: %s", cmd, output).isZero();
        return output;
    }
}
