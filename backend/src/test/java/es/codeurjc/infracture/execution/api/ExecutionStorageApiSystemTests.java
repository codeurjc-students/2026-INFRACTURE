package es.codeurjc.infracture.execution.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.equalTo;

import es.codeurjc.infracture.execution.application.ExecutionReconciler;
import es.codeurjc.infracture.execution.application.PlanCompiler;
import es.codeurjc.infracture.execution.application.RuntimeEngine;
import es.codeurjc.infracture.execution.application.ServiceProbe;
import es.codeurjc.infracture.execution.domain.ExecutionPlan;
import es.codeurjc.infracture.execution.persistence.ExecutionRepository;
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
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.config.AutowireCapableBeanFactory;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

// Drives the real REST API with the real ComposeRuntimeEngine against official PostgreSQL, RabbitMQ and Redis
// images (no demo-app image required). Manual reconciler ticks keep the 0.1 reconciler from aborting the
// execution while containers are stopped before #231 introduces fault tolerance.
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@TestPropertySource(locations = "classpath:admin-test.properties", properties = {
        "infracture.execution.reconciler.enabled=false",
        "infracture.execution.cleanup-retry-pause=0s",
        "infracture.execution.events.poll-interval=1h" })
class ExecutionStorageApiSystemTests {

    private static final String DATABASE = "7c2e4a6b-8d0f-4b1c-9e3a-5f7b9d1c3e5a";
    private static final String BROKER = "0b9c8d7e-6f5a-4b3c-8d2e-1f0a9b8c7d6e";
    private static final String CACHE = "9d8c7b6a-5e4f-4a3b-9c2d-1e0f9a8b7c6d";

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
    private ScenarioRepository scenarios;

    @Autowired
    private ProjectRepository projects;

    @Autowired
    private ExecutionReconciler reconciler;

    @Autowired
    private RuntimeEngine engine;

    @Autowired
    private AutowireCapableBeanFactory beans;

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
        executions.deleteAllInBatch();
        jdbcTemplate.update("UPDATE projects SET cover_scenario_id = NULL, cover_image_key = NULL");
        scenarios.deleteAllInBatch();
        projects.deleteAllInBatch();
    }

    @Test
    void keepsPostgresqlRowsAndRabbitmqTasksAcrossRestartsReturnsRedisEmptyAndRemovesVolumesOnStop()
            throws InterruptedException {
        ApiSession alice = ApiSession.signUp(port);
        String scenario = createScenario(alice, "Storage persistence");
        alice.write().body("""
                {"revision":1,"components":[%s,%s,%s],"connections":[],"workload":null}
                """.formatted(postgresql(DATABASE), rabbitmq(BROKER), redis(CACHE)))
                .put(scenario + "/graph").then().statusCode(200);

        JsonPath reserved = alice.write().body("{\"revision\":2}").post(scenario + "/executions")
                .then().statusCode(202)
                .body("phase", equalTo("RESERVED"))
                .extract().jsonPath();
        long executionId = reserved.getLong("id");
        String project = reserved.getString("plan.project");
        Map<String, String> planLabels = reserved.getMap("plan.labels", String.class, String.class);
        String instanceId = planLabels.get(PlanCompiler.INSTANCE_LABEL);
        assertThat(instanceId).startsWith("test-");
        assertThat(planLabels).containsEntry(PlanCompiler.EXECUTION_LABEL, String.valueOf(executionId));
        assertThat(reserved.getList("plan.nodes.find { it.key == '" + DATABASE + "' }.container.storage"))
                .containsExactly(
                        Map.of("path", "/var/lib/postgresql", "kind", "PERSISTENT"),
                        Map.of("path", "/var/run/postgresql", "kind", "EPHEMERAL"));
        assertThat(reserved.getList("plan.nodes.find { it.key == '" + BROKER + "' }.container.storage"))
                .containsExactly(Map.of("path", "/var/lib/rabbitmq", "kind", "PERSISTENT"));
        assertThat(reserved.getList("plan.nodes.find { it.key == '" + CACHE + "' }.container.storage")).isEmpty();

        startedPlans.add(executions.findById(executionId).orElseThrow().getPlan());

        reconciler.reconcile();
        alice.read().get(scenario + "/executions/current").then().statusCode(200)
                .body("phase", equalTo("RUNNING"));

        String pgContainer = project + "-c-" + DATABASE + "-1";
        String rmqContainer = project + "-c-" + BROKER + "-1";
        String redisContainer = project + "-c-" + CACHE + "-1";

        String pgVolume = assertSingleLabelledVolume(pgContainer, "/var/lib/postgresql", instanceId, executionId,
                DATABASE);
        String rmqVolume = assertSingleLabelledVolume(rmqContainer, "/var/lib/rabbitmq", instanceId, executionId,
                BROKER);
        assertThat(docker("container", "inspect", "-f", "{{len .Mounts}}", redisContainer)).containsExactly("0");

        assertThat(diskUsedKiB(pgContainer, "/var/lib/postgresql")).isLessThanOrEqualTo(150L * 1024);
        assertThat(diskUsedKiB(rmqContainer, "/var/lib/rabbitmq")).isLessThanOrEqualTo(50L * 1024);

        docker("exec", pgContainer, "sh", "-c",
                "PGPASSWORD=\"$POSTGRES_PASSWORD\" psql -h 127.0.0.1 -U app -d app -c "
                        + "\"CREATE TABLE kept_rows(label TEXT); INSERT INTO kept_rows VALUES ('before-stop');\"");
        docker("exec", rmqContainer, "sh", "-c",
                "rabbitmqadmin -u app -p \"$RABBITMQ_DEFAULT_PASS\" declare queue --name infracture.tasks "
                        + "--durable true && "
                        + "rabbitmqadmin -u app -p \"$RABBITMQ_DEFAULT_PASS\" publish message -k infracture.tasks "
                        + "-m '{\"id\":\"task-persisted\"}' -p '{\"delivery_mode\":2}'");
        assertThat(docker("exec", redisContainer, "redis-cli", "SET", "cache:key", "volatile"))
                .containsExactly("OK");
        assertThat(docker("exec", redisContainer, "redis-cli", "GET", "cache:key"))
                .containsExactly("volatile");

        // Normal stop on PostgreSQL, then abrupt SIGKILL across all three stateful/cache containers.
        docker("container", "stop", "-t", "5", pgContainer);
        docker("container", "start", pgContainer);
        waitUntilHealthy(pgContainer);
        assertThat(docker("exec", pgContainer, "sh", "-c",
                "PGPASSWORD=\"$POSTGRES_PASSWORD\" psql -h 127.0.0.1 -U app -d app -tAc "
                        + "\"SELECT label FROM kept_rows\""))
                .containsExactly("before-stop");

        docker("container", "kill", pgContainer, rmqContainer, redisContainer);
        docker("container", "start", pgContainer, rmqContainer, redisContainer);
        waitUntilHealthy(pgContainer);
        waitUntilHealthy(rmqContainer);
        waitUntilHealthy(redisContainer);

        assertThat(docker("exec", pgContainer, "sh", "-c",
                "PGPASSWORD=\"$POSTGRES_PASSWORD\" psql -h 127.0.0.1 -U app -d app -tAc "
                        + "\"SELECT label FROM kept_rows\""))
                .containsExactly("before-stop");
        assertThat(String.join("\n",
                docker("exec", rmqContainer, "rabbitmqctl", "list_queues", "-q", "name", "messages_ready")))
                .containsPattern("infracture\\.tasks\\s+1");
        assertThat(String.join("\n",
                docker("exec", rmqContainer, "sh", "-c",
                        "rabbitmqadmin -u app -p \"$RABBITMQ_DEFAULT_PASS\" get messages -q infracture.tasks "
                                + "-c 1 -a ack_requeue_true")))
                .contains("task-persisted");
        assertThat(docker("exec", redisContainer, "redis-cli", "GET", "cache:key")).isEmpty();
        assertThat(docker("container", "inspect", "-f", "{{len .Mounts}}", redisContainer)).containsExactly("0");

        reconciler.reconcile();
        alice.read().get(scenario + "/executions/current").then().statusCode(200)
                .body("phase", equalTo("RUNNING"))
                .body("components.find { it.key == '" + DATABASE + "' }.status", equalTo("HEALTHY"))
                .body("components.find { it.key == '" + BROKER + "' }.status", equalTo("HEALTHY"))
                .body("components.find { it.key == '" + CACHE + "' }.status", equalTo("HEALTHY"));

        alice.write().post(scenario + "/executions/" + executionId + "/stop").then().statusCode(202);
        reconciler.reconcile();

        alice.read().get(scenario + "/executions/current").then().statusCode(200)
                .body("phase", equalTo("RELEASED"))
                .body("outcome", equalTo("COMPLETED"));
        assertVolumeRemoved(pgVolume);
        assertVolumeRemoved(rmqVolume);
        assertNoLabelledResources(instanceId, executionId);
    }

    @Test
    void removesLabelledVolumesWhenBackendRestartsDuringRunningExecution() {
        ApiSession alice = ApiSession.signUp(port);
        String scenario = createScenario(alice, "Restart cleanup");
        alice.write().body("""
                {"revision":1,"components":[%s,%s],"connections":[],"workload":null}
                """.formatted(postgresql(DATABASE), rabbitmq(BROKER)))
                .put(scenario + "/graph").then().statusCode(200);

        JsonPath reserved = alice.write().body("{\"revision\":2}").post(scenario + "/executions")
                .then().statusCode(202)
                .extract().jsonPath();
        long executionId = reserved.getLong("id");
        String project = reserved.getString("plan.project");
        String instanceId = reserved.getMap("plan.labels", String.class, String.class)
                .get(PlanCompiler.INSTANCE_LABEL);
        startedPlans.add(executions.findById(executionId).orElseThrow().getPlan());

        reconciler.reconcile();

        String pgVolume = assertSingleLabelledVolume(project + "-c-" + DATABASE + "-1", "/var/lib/postgresql",
                instanceId, executionId, DATABASE);
        String rmqVolume = assertSingleLabelledVolume(project + "-c-" + BROKER + "-1", "/var/lib/rabbitmq",
                instanceId, executionId, BROKER);

        ExecutionReconciler restarted = beans.createBean(ExecutionReconciler.class);
        restarted.reconcile();

        alice.read().get(scenario + "/executions/current").then().statusCode(200)
                .body("phase", equalTo("RELEASED"))
                .body("stopCause", equalTo("INTERRUPTION"))
                .body("outcome", equalTo("INTERRUPTED"));
        assertVolumeRemoved(pgVolume);
        assertVolumeRemoved(rmqVolume);
        assertNoLabelledResources(instanceId, executionId);
    }

    private String createScenario(ApiSession owner, String name) {
        long projectId = owner.write().body("{\"name\":\"Storage lab\"}").post("/api/v1/projects")
                .then().statusCode(201).extract().jsonPath().getLong("id");
        long scenarioId = owner.write().body("{\"name\":\"" + name + "\"}")
                .post("/api/v1/projects/" + projectId + "/scenarios")
                .then().statusCode(201).extract().jsonPath().getLong("id");
        return "/api/v1/projects/" + projectId + "/scenarios/" + scenarioId;
    }

    private static String postgresql(String key) {
        return """
                {"key":"%s","templateKey":"postgresql","name":"orders-db","position":{"x":0,"y":0},
                 "profile":"DEFAULT","parameters":{"queryDelayMs":0}}""".formatted(key);
    }

    private static String rabbitmq(String key) {
        return """
                {"key":"%s","templateKey":"rabbitmq","name":"tasks-broker","position":{"x":200,"y":0},
                 "profile":"DEFAULT","parameters":{}}""".formatted(key);
    }

    private static String redis(String key) {
        return """
                {"key":"%s","templateKey":"redis","name":"orders-cache","position":{"x":400,"y":0},
                 "profile":"DEFAULT","parameters":{}}""".formatted(key);
    }

    private static String assertSingleLabelledVolume(String container, String expectedDestination, String instanceId,
            long executionId, String componentKey) {
        assertThat(docker("container", "inspect", "-f", "{{len .Mounts}}", container)).containsExactly("1");
        String mount = docker("container", "inspect", "-f",
                "{{range .Mounts}}{{.Type}} {{.Name}} {{.Destination}}{{end}}", container).getFirst();
        String[] parts = mount.split(" ");
        assertThat(parts).hasSize(3);
        assertThat(parts[0]).isEqualTo("volume");
        String volumeName = parts[1];
        assertThat(parts[2]).isEqualTo(expectedDestination);
        assertThat(docker("volume", "inspect", "-f",
                "{{index .Labels \"" + PlanCompiler.INSTANCE_LABEL + "\"}} "
                        + "{{index .Labels \"" + PlanCompiler.EXECUTION_LABEL + "\"}} "
                        + "{{index .Labels \"" + PlanCompiler.COMPONENT_LABEL + "\"}}",
                volumeName)).containsExactly(instanceId + " " + executionId + " " + componentKey);
        return volumeName;
    }

    private static long diskUsedKiB(String container, String path) {
        return Long.parseLong(docker("exec", container, "du", "-sk", path).getFirst().split("\\s+")[0]);
    }

    private static void assertVolumeRemoved(String volumeName) {
        assertThat(docker("volume", "ls", "-q", "--filter", "name=^" + volumeName + "$")).isEmpty();
    }

    private static void assertNoLabelledResources(String instanceId, long executionId) {
        String instanceFilter = "label=" + PlanCompiler.INSTANCE_LABEL + "=" + instanceId;
        String executionFilter = "label=" + PlanCompiler.EXECUTION_LABEL + "=" + executionId;
        assertThat(docker("container", "ls", "-aq", "--filter", instanceFilter, "--filter", executionFilter))
                .isEmpty();
        assertThat(docker("network", "ls", "-q", "--filter", instanceFilter, "--filter", executionFilter))
                .isEmpty();
        assertThat(docker("volume", "ls", "-q", "--filter", instanceFilter, "--filter", executionFilter))
                .isEmpty();
    }

    private static void waitUntilHealthy(String container) throws InterruptedException {
        Instant deadline = Instant.now().plusSeconds(60);
        while (Instant.now().isBefore(deadline)) {
            if ("healthy".equals(docker("container", "inspect", "-f", "{{.State.Health.Status}}", container)
                    .getFirst())) {
                return;
            }
            Thread.sleep(300);
        }
        throw new AssertionError("Container did not become healthy after restart: " + container);
    }

    private static List<String> docker(String... arguments) {
        List<String> command = new ArrayList<>(List.of("docker"));
        command.addAll(List.of(arguments));
        try {
            Process process = new ProcessBuilder(command).redirectErrorStream(true).start();
            String output = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
            assertThat(process.waitFor()).as(String.join(" ", command) + "\n" + output).isZero();
            List<String> lines = new ArrayList<>();
            for (String line : output.split("\\R")) {
                if (!line.isBlank()) {
                    lines.add(line.strip());
                }
            }
            return lines;
        } catch (IOException exception) {
            throw new IllegalStateException(exception);
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(exception);
        }
    }
}
