package es.codeurjc.infracture.project.api;

import static es.codeurjc.infracture.shared.api.ProblemResponses.problem;
import static io.restassured.RestAssured.given;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.empty;
import static org.hamcrest.Matchers.equalTo;
import static org.hamcrest.Matchers.notNullValue;
import static org.hamcrest.Matchers.nullValue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doCallRealMethod;
import static org.mockito.Mockito.doNothing;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.when;

import es.codeurjc.infracture.execution.application.ComponentStatus;
import es.codeurjc.infracture.execution.application.ExecutionReconciler;
import es.codeurjc.infracture.execution.application.ResourceUsage;
import es.codeurjc.infracture.execution.application.RuntimeEngine;
import es.codeurjc.infracture.execution.application.RuntimeEngineException;
import es.codeurjc.infracture.execution.application.RuntimeStatus;
import es.codeurjc.infracture.execution.application.ServiceProbe;
import es.codeurjc.infracture.execution.application.StartCancelledException;
import es.codeurjc.infracture.execution.application.TelemetryCollector;
import es.codeurjc.infracture.project.application.DeletionService;
import es.codeurjc.infracture.shared.TestDatabase;
import es.codeurjc.infracture.shared.storage.ObjectStorage;
import es.codeurjc.infracture.shared.storage.StorageUnavailableException;
import io.restassured.specification.RequestSpecification;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;
import java.util.function.Supplier;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.config.AutowireCapableBeanFactory;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

// The loops are off, so each test decides when the reconciler and the deletion take their next step.
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@TestPropertySource(locations = "classpath:admin-test.properties", properties = {
        "infracture.execution.reconciler.enabled=false",
        "infracture.execution.cleanup-retry-pause=0s" })
@Testcontainers
class DeletionApiSystemTests {

    private static final String NODE = "0b6f3c1e-58a4-4d55-9e2b-6d8f0b7a1c01";
    private static final String DOCKER_ERROR = "docker volume rm failed: volume is in use";
    private static final String INCOMPLETE = "Some of its data could not be removed. It is retried automatically.";

    static final TestDatabase testDatabase = TestDatabase.create();

    @Container
    static final GenericContainer<?> rustfs = new GenericContainer<>("rustfs/rustfs:1.0.6")
            .withEnv("RUSTFS_ACCESS_KEY", "deletion-test")
            .withEnv("RUSTFS_SECRET_KEY", "deletion-test-secret")
            .withExposedPorts(9000)
            .waitingFor(Wait.forHttp("/health").forPort(9000));

    @DynamicPropertySource
    static void services(DynamicPropertyRegistry registry) {
        testDatabase.register(registry);
        registry.add("infracture.storage.endpoint",
                () -> "http://%s:%d".formatted(rustfs.getHost(), rustfs.getMappedPort(9000)));
        registry.add("infracture.storage.access-key", () -> "deletion-test");
        registry.add("infracture.storage.secret-key", () -> "deletion-test-secret");
    }

    enum Moment {
        IDLE, RESERVED, STARTING, RUNNING, CLEANUP_PENDING, RELEASED
    }

    @LocalServerPort
    private int port;

    @Autowired
    private ExecutionReconciler reconciler;

    @Autowired
    private TelemetryCollector telemetry;

    @Autowired
    private DeletionService deletions;

    @Autowired
    private AutowireCapableBeanFactory beans;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private PlatformTransactionManager transactionManager;

    @MockitoSpyBean
    private ObjectStorage storage;

    @MockitoBean
    private RuntimeEngine engine;

    @MockitoBean
    private ServiceProbe probe;

    private ApiSession alice;

    @BeforeEach
    void healthyExperimentsAndASignedInOwner() {
        when(engine.status(any()))
                .thenReturn(new RuntimeStatus(Map.of(UUID.fromString(NODE), ComponentStatus.HEALTHY), null));
        when(engine.usage(any())).thenReturn(Map.of(UUID.fromString(NODE), new ResourceUsage(12.5, 1024L)));
        alice = ApiSession.signUp(port);
    }

    @ParameterizedTest
    @EnumSource(Moment.class)
    void deletesAScenarioAtAnyMomentOfItsExperimentAndFreesTheReservation(Moment moment) {
        String project = createProject("Lab");
        String doomed = createScenario(project, "Doomed");
        String kept = createScenario(project, "Kept");
        switch (moment) {
            case IDLE -> delete(doomed, 202);
            case RESERVED -> {
                run(doomed);
                delete(doomed, 202);
            }
            case STARTING -> {
                run(doomed);
                doAnswer(start -> {
                    BooleanSupplier cancelled = start.getArgument(1);
                    assertThat(cancelled.getAsBoolean()).isFalse();
                    delete(doomed, 202);
                    assertThat(cancelled.getAsBoolean()).isTrue();
                    throw new StartCancelledException("cancelled");
                }).doNothing().when(engine).up(any(), any());
                reconciler.reconcile();
            }
            case RUNNING -> {
                run(doomed);
                reconciler.reconcile();
                telemetry.collect();
                delete(doomed, 202);
            }
            case CLEANUP_PENDING -> {
                run(doomed);
                reconciler.reconcile();
                doThrow(new RuntimeEngineException(DOCKER_ERROR)).doNothing().when(engine).down(any());
                stop(doomed);
                reconciler.reconcile();
                delete(doomed, 202);
            }
            case RELEASED -> {
                runToTheEnd(doomed);
                delete(doomed, 202);
            }
        }

        Supplier<List<Long>> history = historyOf(doomed);
        alice.read().get(doomed).then().spec(problem(404, "Scenario not found"));
        boolean experimentOpen = moment != Moment.IDLE && moment != Moment.RELEASED;
        deletions.completePending();
        alice.read().get(project + "/scenarios/deletions").then().statusCode(200)
                .body("name", experimentOpen ? contains("Doomed") : empty());
        if (experimentOpen) {
            alice.write().body("{\"revision\":2}").post(kept + "/executions").then().statusCode(409);
            reconciler.reconcile();
            deletions.completePending();
        }

        alice.read().get(project + "/scenarios/deletions").then().body("", empty());
        assertThat(history.get()).containsOnly(0L);
        assertThat(count("SELECT count(*) FROM components WHERE scenario_id = " + id(doomed))).isZero();
        delete(doomed, 404);
        alice.read().get(project + "/scenarios").then().body("content.name", contains("Kept"));
        runToTheEnd(kept);
    }

    @Test
    void hidesAPendingScenarioFromEveryRouteAndRejectsWorkOnIt() {
        String project = createProject("Public lab");
        String doomed = createScenario(project, "Doomed");
        alice.write().body("{\"visibility\":\"PUBLIC\"}").put(project + "/visibility").then().statusCode(200);
        run(doomed);
        reconciler.reconcile();
        String execution = doomed + "/executions/" + currentId(doomed);
        String publicScenario = doomed.replace("/api/v1/", "/api/v1/public/");

        ApiSession bob = ApiSession.signUp(port);
        bob.write().delete(doomed).then().spec(problem(404, "Project not found"));
        bob.write().delete(project).then().spec(problem(404, "Project not found"));
        bob.read().get(project + "/scenarios/deletions").then().statusCode(404);
        given().port(port).get(project + "/scenarios/deletions").then().statusCode(401);
        bob.read().get(publicScenario + "/graph").then().statusCode(200);

        delete(doomed, 202);
        delete(doomed, 202);

        for (String path : List.of(doomed, doomed + "/graph", doomed + "/executions/current", execution,
                execution + "/event-page", execution + "/metrics", publicScenario, publicScenario + "/graph")) {
            alice.read().get(path).then().spec(problem(404, "Scenario not found"));
        }
        alice.write().body("{\"name\":\"New name\"}").put(doomed).then().statusCode(404);
        alice.write().body(graph(2)).put(doomed + "/graph").then().statusCode(404);
        alice.write().body("{\"revision\":2}").post(doomed + "/executions").then().statusCode(404);
        alice.write().body("{\"scenarioId\":" + id(doomed) + "}").put(project + "/cover-scenario")
                .then().statusCode(404);
        alice.read().get("/api/v1/executions").then().statusCode(200).body("content", empty());
        bob.read().get(project.replace("/api/v1/", "/api/v1/public/") + "/scenarios").then()
                .body("content", empty());
        bob.read().get("/api/v1/projects/deletions").then().statusCode(200).body("", empty());

        jdbc.update("UPDATE users SET active = false WHERE id = " + ownerId(project));
        delete(doomed, 401);
        Supplier<List<Long>> history = historyOf(doomed);
        reconciler.reconcile();
        deletions.completePending();
        assertThat(history.get()).containsOnly(0L);
    }

    @Test
    void replacesTheCoverWithTheOldestRemainingScenarioAndRemovesItsImageDespiteAStorageFailure() {
        String project = createProject("Covers");
        String first = createScenario(project, "First");
        String second = createScenario(project, "Second");
        String third = createScenario(project, "Third");
        String firstImage = coverKey(project);
        assertThat(storage.get(firstImage)).isPresent();

        delete(third, 202);
        deletions.completePending();
        assertThat(coverKey(project)).isEqualTo(firstImage);
        alice.read().get(project).then().body("coverScenarioId", equalTo((int) id(first)));

        doThrow(new StorageUnavailableException(new RuntimeException("down"))).when(storage).delete(anyString());
        delete(first, 202);
        alice.read().get(project).then().body("coverScenarioId", equalTo((int) id(second)))
                .body("coverUrl", notNullValue());
        String secondImage = coverKey(project);
        assertThat(secondImage).isNotEqualTo(firstImage);
        deletions.completePending();
        alice.read().get(project + "/scenarios/deletions").then()
                .body("name", contains("First")).body("error", contains(INCOMPLETE));
        assertThat(storage.get(firstImage)).isPresent();

        doCallRealMethod().when(storage).delete(anyString());
        deletions.completePending();
        alice.read().get(project + "/scenarios/deletions").then().body("", empty());
        assertThat(storage.get(firstImage)).isEmpty();
        assertThat(storage.get(secondImage)).isPresent();

        delete(second, 202);
        deletions.completePending();
        alice.read().get(project).then().statusCode(200)
                .body("coverScenarioId", nullValue()).body("coverUrl", nullValue());
        assertThat(storage.get(secondImage)).isEmpty();
    }

    @Test
    void showsTheLogoWhenTheReplacementCoverCannotBeGenerated() {
        String project = createProject("No storage");
        String first = createScenario(project, "First");
        String second = createScenario(project, "Second");
        doThrow(new StorageUnavailableException(new RuntimeException("down")))
                .when(storage).put(anyString(), any(), anyString());

        delete(first, 202);

        alice.read().get(project).then().body("coverScenarioId", equalTo((int) id(second)))
                .body("coverUrl", nullValue());
    }

    @Test
    void waitsForTheOwnerWhenTheCleanupIsExhaustedAndFinishesAfterTheRetry() {
        String project = createProject("Stuck");
        String doomed = createScenario(project, "Doomed");
        run(doomed);
        reconciler.reconcile();
        doThrow(new RuntimeEngineException(DOCKER_ERROR)).when(engine).down(any());
        delete(doomed, 202);

        advance();
        alice.read().get(project + "/scenarios/deletions").then().body("error", contains(nullValue()));
        advance();
        advance();
        alice.read().get(project + "/scenarios/deletions").then().body("error", contains(DOCKER_ERROR));

        doNothing().when(engine).down(any());
        advance();
        alice.read().get(project + "/scenarios/deletions").then().body("name", contains("Doomed"));
        delete(doomed, 202);
        alice.read().get(project + "/scenarios/deletions").then().body("error", contains(nullValue()));
        advance();
        alice.read().get(project + "/scenarios/deletions").then().body("", empty());
    }

    @Test
    void deletesAProjectWithSeveralHistoriesAcrossADatabaseFailureAndARestartAndKeepsTheOthers() {
        String other = createProject("Other");
        String otherScenario = createScenario(other, "Other run");
        runToTheEnd(otherScenario);
        Supplier<List<Long>> otherHistory = historyOf(otherScenario);
        List<Long> otherRows = otherHistory.get();
        String otherImage = coverKey(other);
        long accounts = count("SELECT count(*) FROM users");
        long templates = count("SELECT count(*) FROM component_template");

        String project = createProject("Doomed lab");
        alice.write().body("{\"visibility\":\"PUBLIC\"}").put(project + "/visibility").then().statusCode(200);
        String finished = createScenario(project, "Finished");
        String running = createScenario(project, "Running");
        createScenario(project, "Never run");
        String image = coverKey(project);
        runToTheEnd(finished);
        run(running);
        reconciler.reconcile();
        telemetry.collect();
        Supplier<List<Long>> finishedHistory = historyOf(finished);
        Supplier<List<Long>> runningHistory = historyOf(running);
        assertThat(finishedHistory.get()).doesNotContain(0L);
        assertThat(runningHistory.get()).doesNotContain(0L);

        delete(project, 202);

        alice.read().get(project).then().spec(problem(404, "Project not found"));
        alice.read().get(project + "/scenarios").then().statusCode(404);
        alice.read().get(project + "/cover").then().statusCode(404);
        alice.read().get(project.replace("/api/v1/", "/api/v1/public/")).then().statusCode(404);
        alice.read().get("/api/v1/projects").then().body("content.name", contains("Other"));
        alice.write().body("{\"name\":\"Late\"}").post(project + "/scenarios").then().statusCode(404);
        alice.write().body("{\"name\":\"Late\"}").put(project).then().statusCode(404);

        jdbc.execute("""
                CREATE FUNCTION refuse() RETURNS TRIGGER LANGUAGE plpgsql AS $$
                BEGIN RAISE EXCEPTION 'injected failure'; END; $$""");
        jdbc.execute("CREATE TRIGGER refuse BEFORE DELETE ON scenarios FOR EACH ROW EXECUTE FUNCTION refuse()");
        deletions.completePending();
        alice.read().get("/api/v1/projects/deletions").then()
                .body("name", contains("Doomed lab")).body("error", contains(INCOMPLETE));
        assertThat(finishedHistory.get()).doesNotContain(0L);
        jdbc.execute("DROP TRIGGER refuse ON scenarios");
        jdbc.execute("DROP FUNCTION refuse");

        // New beans play the process that comes back after a restart.
        beans.createBean(ExecutionReconciler.class).reconcile();
        DeletionService restarted = beans.createBean(DeletionService.class);
        restarted.completePending();

        alice.read().get("/api/v1/projects/deletions").then().body("", empty());
        assertThat(count("SELECT count(*) FROM projects WHERE id = " + id(project))).isZero();
        assertThat(count("SELECT count(*) FROM scenarios WHERE project_id = " + id(project))).isZero();
        assertThat(finishedHistory.get()).containsOnly(0L);
        assertThat(runningHistory.get()).containsOnly(0L);
        assertThat(storage.get(image)).isEmpty();
        assertThat(otherHistory.get()).isEqualTo(otherRows);
        assertThat(storage.get(otherImage)).isPresent();
        assertThat(count("SELECT count(*) FROM users")).isEqualTo(accounts);
        assertThat(count("SELECT count(*) FROM component_template")).isEqualTo(templates);
        delete(project, 404);
    }

    @Test
    void theDatabaseRefusesToDeleteAScenarioWhoseExecutionIsStillOpen() {
        String doomed = createScenario(createProject("Guard"), "Doomed");
        run(doomed);

        assertThatThrownBy(() -> jdbc.update("DELETE FROM scenarios WHERE id = " + id(doomed)))
                .isInstanceOf(DataIntegrityViolationException.class);

        delete(doomed, 202);
        reconciler.reconcile();
        deletions.completePending();
    }

    @Test
    void requestsThatWaitForTheDeletionFindNothingAfterItAndRepeatingItIsAccepted() throws Exception {
        String project = createProject("Race");
        String doomed = createScenario(project, "Doomed");
        TransactionTemplate transaction = new TransactionTemplate(transactionManager);

        List<CompletableFuture<Integer>> late = transaction.execute(status -> {
            deletions.requestProjectDeletion(ownerId(project), id(project));
            // One at a time: each write uses the CSRF token it has just asked for.
            RequestSpecification run = alice.write().body("{\"revision\":2}");
            CompletableFuture<Integer> running = CompletableFuture
                    .supplyAsync(() -> run.post(doomed + "/executions").statusCode());
            awaitLockWaiters(1);
            RequestSpecification create = alice.write().body("{\"name\":\"Late\"}");
            CompletableFuture<Integer> creating = CompletableFuture
                    .supplyAsync(() -> create.post(project + "/scenarios").statusCode());
            awaitLockWaiters(2);
            RequestSpecification repeat = alice.write();
            CompletableFuture<Integer> deleting = CompletableFuture
                    .supplyAsync(() -> repeat.delete(project).statusCode());
            awaitLockWaiters(3);
            return List.of(running, creating, deleting);
        });

        assertThat(late.get(0).get(10, TimeUnit.SECONDS)).isEqualTo(404);
        assertThat(late.get(1).get(10, TimeUnit.SECONDS)).isEqualTo(404);
        assertThat(late.get(2).get(10, TimeUnit.SECONDS)).isEqualTo(202);
        assertThat(count("SELECT count(*) FROM executions WHERE scenario_id = " + id(doomed))).isZero();
        assertThat(count("SELECT count(*) FROM scenarios WHERE project_id = " + id(project))).isEqualTo(1);
    }

    private void awaitLockWaiters(int expected) {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
        while (count("SELECT count(*) FROM pg_stat_activity WHERE datname = current_database()"
                + " AND wait_event_type = 'Lock'") < expected) {
            // Inside a transaction, PostgreSQL keeps showing the first activity it read.
            jdbc.execute("SELECT pg_stat_clear_snapshot()");
            assertThat(System.nanoTime()).as("%d requests wait for the row locks", expected).isLessThan(deadline);
            try {
                Thread.sleep(20);
            } catch (InterruptedException exception) {
                Thread.currentThread().interrupt();
                return;
            }
        }
    }

    private String createProject(String name) {
        return "/api/v1/projects/" + alice.write().body("{\"name\":\"" + name + "\"}").post("/api/v1/projects")
                .then().statusCode(201).extract().jsonPath().getLong("id");
    }

    private String createScenario(String project, String name) {
        String scenario = project + "/scenarios/" + alice.write().body("{\"name\":\"" + name + "\"}")
                .post(project + "/scenarios").then().statusCode(201).extract().jsonPath().getLong("id");
        alice.write().body(graph(1)).put(scenario + "/graph").then().statusCode(200);
        return scenario;
    }

    private static String graph(int revision) {
        return """
                {"revision":%d,"components":[{"key":"%s","templateKey":"http-service","name":"orders",
                "position":{"x":0,"y":0},"profile":"STATELESS","parameters":{"responseDelayMs":0,
                "responseJitterMs":0,"maxConcurrentRequests":20,"errorRatePercent":0}}],"connections":[]}
                """.formatted(revision, NODE);
    }

    private void delete(String path, int status) {
        alice.write().delete(path).then().statusCode(status);
    }

    private void run(String scenario) {
        alice.write().body("{\"revision\":2}").post(scenario + "/executions").then().statusCode(202);
    }

    private void runToTheEnd(String scenario) {
        run(scenario);
        reconciler.reconcile();
        telemetry.collect();
        stop(scenario);
        reconciler.reconcile();
        alice.read().get(scenario + "/executions/current").then().body("phase", equalTo("RELEASED"));
    }

    private void advance() {
        reconciler.reconcile();
        deletions.completePending();
    }

    private void stop(String scenario) {
        String execution = scenario + "/executions/" + currentId(scenario);
        alice.write().post(execution + "/stop").then().statusCode(202);
    }

    private long currentId(String scenario) {
        return alice.read().get(scenario + "/executions/current").then().statusCode(200)
                .extract().jsonPath().getLong("id");
    }

    private long ownerId(String project) {
        return count("SELECT owner_id FROM projects WHERE id = " + id(project));
    }

    private String coverKey(String project) {
        return jdbc.queryForObject("SELECT cover_image_key FROM projects WHERE id = " + id(project), String.class);
    }

    // Counts the history of the scenario by the ids it has now, so rows left behind by a deletion still count.
    private Supplier<List<Long>> historyOf(String scenario) {
        String executions = ids("SELECT id FROM executions WHERE scenario_id = " + id(scenario));
        String components = ids("SELECT id FROM executed_components WHERE execution_id IN (" + executions + ")");
        return () -> List.of(
                count("SELECT count(*) FROM executions WHERE id IN (" + executions + ")"),
                count("SELECT count(*) FROM executed_components WHERE id IN (" + components + ")"),
                count("SELECT count(*) FROM execution_events WHERE execution_id IN (" + executions + ")"),
                count("SELECT count(*) FROM execution_metric_samples WHERE executed_component_id IN ("
                        + components + ")"));
    }

    private String ids(String sql) {
        return jdbc.queryForObject("SELECT COALESCE(string_agg(id::text, ','), '0') FROM (" + sql + ") AS found",
                String.class);
    }

    private long count(String sql) {
        return jdbc.queryForObject(sql, Long.class);
    }

    private static long id(String path) {
        return Long.parseLong(path.substring(path.lastIndexOf('/') + 1));
    }
}
