package es.codeurjc.infracture.identity.api;

import static es.codeurjc.infracture.shared.api.ProblemResponses.problem;
import static io.restassured.RestAssured.given;
import static org.assertj.core.api.Assertions.assertThat;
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
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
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
import es.codeurjc.infracture.identity.TestImages;
import es.codeurjc.infracture.identity.application.AccountDeletionService;
import es.codeurjc.infracture.project.application.DeletionService;
import es.codeurjc.infracture.shared.TestDatabase;
import es.codeurjc.infracture.shared.storage.ObjectStorage;
import es.codeurjc.infracture.shared.storage.StorageUnavailableException;
import io.restassured.filter.cookie.CookieFilter;
import io.restassured.http.ContentType;
import io.restassured.specification.RequestSpecification;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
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

// The scheduled loops are off, so each test controls reconciliation, project deletion and account deletion.
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@TestPropertySource(locations = "classpath:admin-test.properties", properties = {
        "infracture.execution.reconciler.enabled=false",
        "infracture.execution.cleanup-retry-pause=0s" })
@Testcontainers
class AccountDeletionApiSystemTests {

    private static final String ADMIN_EMAIL = "admin@example.com";
    private static final String ADMIN_PASSWORD = "A secure initial admin 2026!";
    private static final String USER_PASSWORD = "A secure account deletion 2026!";
    private static final String NODE = "0b6f3c1e-58a4-4d55-9e2b-6d8f0b7a1c01";
    private static final String DOCKER_ERROR = "docker volume rm failed: volume is in use";
    private static final String INCOMPLETE = "Some of its data could not be removed. It is retried automatically.";
    private static final AtomicInteger ACCOUNTS = new AtomicInteger();

    static final TestDatabase testDatabase = TestDatabase.create();

    @Container
    static final GenericContainer<?> rustfs = new GenericContainer<>("rustfs/rustfs:1.0.6")
            .withEnv("RUSTFS_ACCESS_KEY", "account-del-test")
            .withEnv("RUSTFS_SECRET_KEY", "account-del-test-secret")
            .withExposedPorts(9000)
            .waitingFor(Wait.forHttp("/health").forPort(9000));

    @DynamicPropertySource
    static void services(DynamicPropertyRegistry registry) {
        testDatabase.register(registry);
        registry.add("infracture.storage.endpoint",
                () -> "http://%s:%d".formatted(rustfs.getHost(), rustfs.getMappedPort(9000)));
        registry.add("infracture.storage.access-key", () -> "account-del-test");
        registry.add("infracture.storage.secret-key", () -> "account-del-test-secret");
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
    private DeletionService projectDeletions;

    @Autowired
    private AccountDeletionService accountDeletions;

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

    private CookieFilter admin;

    @BeforeEach
    void healthyExperimentsAndSignedInAdmin() {
        doCallRealMethod().when(storage).delete(anyString());
        doCallRealMethod().when(storage).keys(anyString());
        doNothing().when(engine).up(any(), any());
        doNothing().when(engine).down(any());
        when(engine.status(any()))
                .thenReturn(new RuntimeStatus(Map.of(UUID.fromString(NODE), ComponentStatus.HEALTHY), null));
        when(engine.usage(any())).thenReturn(Map.of(UUID.fromString(NODE), new ResourceUsage(12.5, 1024L)));
        admin = login(ADMIN_EMAIL, ADMIN_PASSWORD);
    }

    @Test
    void enforcesAdminOnlyEndpointSoleAdminProtectionAndSelfDeletionRules() {
        Account ordinary = register("Ordinary");
        long adminId = jdbc.queryForObject("SELECT id FROM users WHERE role = 'ADMIN'", Long.class);
        String adminProject = createProject(admin, "Admin project");

        // Visitor -> 401
        csrf(new CookieFilter()).delete("/api/v1/admin/users/" + ordinary.id).then().statusCode(401);
        given().port(port).get("/api/v1/admin/users/deletions").then().statusCode(401);
        write(new CookieFilter()).body("{\"currentPassword\":\"x\"}").delete("/api/v1/users/me").then().statusCode(401);

        // Ordinary user cannot use admin endpoints (403).
        csrf(ordinary.cookies).delete("/api/v1/admin/users/" + ordinary.id)
                .then().spec(problem(403, "You do not have permission to perform this action."));
        csrf(ordinary.cookies).delete("/api/v1/admin/users/" + adminId)
                .then().spec(problem(403, "You do not have permission to perform this action."));
        given().port(port).filter(ordinary.cookies).get("/api/v1/admin/users/deletions")
                .then().spec(problem(403, "You do not have permission to perform this action."));

        // Admin cannot delete unknown user (404) or sole admin via admin API or /users/me (409).
        csrf(admin).delete("/api/v1/admin/users/999999").then().spec(problem(404, "User not found"));
        csrf(admin).delete("/api/v1/admin/users/" + adminId)
                .then().spec(problem(409, "The administrator cannot be deactivated or deleted"));
        write(admin).body("{\"currentPassword\":\"%s\"}".formatted(ADMIN_PASSWORD))
                .delete("/api/v1/users/me")
                .then().spec(problem(409, "The administrator cannot be deactivated or deleted"));

        given().port(port).filter(admin).get("/api/v1/admin/users/deletions").then().statusCode(200).body("", empty());
        given().port(port).filter(admin).get("/api/v1/admin/users/" + adminId).then().statusCode(200)
                .body("active", equalTo(true));
        given().port(port).filter(admin).get(adminProject).then().statusCode(200);
    }

    @Test
    void ownerDeletesOwnAccountWithCurrentPasswordRevokingSessionsAndCleaningOwnedResources() {
        Account self = register("Self Remover");
        uploadAvatar(self);
        String avatar = avatarKey(self.id);
        String project = createProject(self.cookies, "Own lab");
        publish(self.cookies, project);
        String scenario = createScenario(self.cookies, project, "Active");
        String cover = coverKey(project);
        run(self.cookies, scenario);
        reconciler.reconcile();

        // Wrong password and unexpected fields are rejected without touching the account or session.
        write(self.cookies).body("{\"currentPassword\":\"wrong\"}")
                .delete("/api/v1/users/me")
                .then().spec(problem(400, "Current password is incorrect"));
        write(self.cookies).body("{\"currentPassword\":\"%s\",\"role\":\"ADMIN\"}".formatted(USER_PASSWORD))
                .delete("/api/v1/users/me").then().statusCode(400);
        given().port(port).filter(self.cookies).get("/api/v1/users/me").then().statusCode(200);

        // Valid current password starts two-step deletion and clears cookies immediately.
        write(self.cookies).body("{\"currentPassword\":\"%s\"}".formatted(USER_PASSWORD))
                .delete("/api/v1/users/me")
                .then().statusCode(202);
        given().port(port).filter(self.cookies).get("/api/v1/users/me").then().statusCode(401);
        given().port(port).get("/api/v1/public/users/" + self.username).then().statusCode(404);
        given().port(port).get(project.replace("/api/v1/", "/api/v1/public/")).then().statusCode(404);

        advance();
        assertThat(count("SELECT count(*) FROM users WHERE id = " + self.id)).isZero();
        assertThat(count("SELECT count(*) FROM projects WHERE owner_id = " + self.id)).isZero();
        assertThat(storage.get(avatar)).isEmpty();
        assertThat(storage.get(cover)).isEmpty();
    }

    @ParameterizedTest
    @EnumSource(Moment.class)
    void deletesAccountAtAnyExecutionMomentRevokingAccessAndPreservingOtherAccountsAndCatalogue(Moment moment)
            throws Exception {
        Account victim = register("Victim");
        Account keeper = register("Keeper");
        uploadAvatar(victim);
        uploadAvatar(keeper);
        String victimAvatar = avatarKey(victim.id);
        String victimStaleAvatar = "avatars/" + victim.id + "/stale-orphan.png";
        storage.put(victimStaleAvatar, TestImages.png(128, 128), "image/png");
        String keeperAvatar = avatarKey(keeper.id);

        String victimPublic = createProject(victim.cookies, "Victim public");
        publish(victim.cookies, victimPublic);
        String victimScenario = createScenario(victim.cookies, victimPublic, "Main");
        String victimCover = coverKey(victimPublic);

        String victimPrivate = createProject(victim.cookies, "Victim private");
        createScenario(victim.cookies, victimPrivate, "Private");
        String victimPrivateCover = coverKey(victimPrivate);

        String keeperProject = createProject(keeper.cookies, "Keeper public");
        publish(keeper.cookies, keeperProject);
        String keeperScenario = createScenario(keeper.cookies, keeperProject, "Keeper run");
        runToTheEnd(keeper.cookies, keeperScenario);
        String keeperCover = coverKey(keeperProject);
        Supplier<List<Long>> keeperHistory = historyOf(keeperScenario);
        List<Long> keeperRows = keeperHistory.get();
        long templatesBefore = count("SELECT count(*) FROM component_template");

        CompletableFuture<Boolean> streamClosed = null;
        switch (moment) {
            case IDLE -> deleteAccount(victim.id, 202);
            case RESERVED -> {
                run(victim.cookies, victimScenario);
                streamClosed = openStreamAndAwaitClose(victim.cookies, victimScenario,
                        currentId(victim.cookies, victimScenario));
                deleteAccount(victim.id, 202);
            }
            case STARTING -> {
                run(victim.cookies, victimScenario);
                doAnswer(start -> {
                    BooleanSupplier cancelled = start.getArgument(1);
                    assertThat(cancelled.getAsBoolean()).isFalse();
                    deleteAccount(victim.id, 202);
                    assertThat(cancelled.getAsBoolean()).isTrue();
                    throw new StartCancelledException("cancelled");
                }).doNothing().when(engine).up(any(), any());
                reconciler.reconcile();
            }
            case RUNNING -> {
                run(victim.cookies, victimScenario);
                reconciler.reconcile();
                telemetry.collect();
                streamClosed = openStreamAndAwaitClose(victim.cookies, victimScenario,
                        currentId(victim.cookies, victimScenario));
                deleteAccount(victim.id, 202);
            }
            case CLEANUP_PENDING -> {
                run(victim.cookies, victimScenario);
                reconciler.reconcile();
                doThrow(new RuntimeEngineException(DOCKER_ERROR)).doNothing().when(engine).down(any());
                stop(victim.cookies, victimScenario);
                reconciler.reconcile();
                deleteAccount(victim.id, 202);
            }
            case RELEASED -> {
                runToTheEnd(victim.cookies, victimScenario);
                deleteAccount(victim.id, 202);
            }
        }

        Supplier<List<Long>> victimHistory = historyOf(victimScenario);
        if (streamClosed != null) {
            assertThat(streamClosed.get(5, TimeUnit.SECONDS)).isTrue();
        }

        // Immediate revocation, public hiding and admin list exclusion.
        given().port(port).filter(victim.cookies).get("/api/v1/users/me").then().statusCode(401);
        csrf(victim.cookies).post("/api/v1/auth/refresh").then().statusCode(401);
        write(new CookieFilter()).body("""
                {"email":"%s","password":"%s"}
                """.formatted(victim.email, USER_PASSWORD))
                .post("/api/v1/auth/login").then().statusCode(401);

        given().port(port).get("/api/v1/public/users/" + victim.username).then().statusCode(404);
        given().port(port).get("/api/v1/public/users/" + victim.username + "/avatar").then().statusCode(404);
        given().port(port).get(victimPublic.replace("/api/v1/", "/api/v1/public/")).then().statusCode(404);
        given().port(port).get(victimPublic.replace("/api/v1/", "/api/v1/public/") + "/cover").then().statusCode(404);
        given().port(port).get("/api/v1/public/projects?author=" + victim.username)
                .then().statusCode(200).body("content", empty());

        given().port(port).filter(admin).get("/api/v1/admin/users?q=" + victim.username)
                .then().statusCode(200).body("content", empty());
        given().port(port).filter(admin).get("/api/v1/admin/users/" + victim.id).then().statusCode(404);
        write(admin).body("{\"displayName\":\"Nope\"}").patch("/api/v1/admin/users/" + victim.id)
                .then().statusCode(404);
        csrf(admin).post("/api/v1/admin/users/" + victim.id + "/reactivate").then().statusCode(404);

        boolean experimentOpen = moment != Moment.IDLE && moment != Moment.RELEASED;
        given().port(port).filter(admin).get("/api/v1/admin/users/deletions")
                .then().statusCode(200)
                .body("username", contains(victim.username))
                .body("[0].encodedPassword", nullValue())
                .body("[0].remainingProjects", equalTo(2))
                .body("[0].activeExecution", experimentOpen ? notNullValue() : nullValue());

        // Pending cleanup is not completed deletion while the experiment is open.
        projectDeletions.completePending();
        accountDeletions.completePending();
        if (experimentOpen) {
            given().port(port).filter(admin).get("/api/v1/admin/users/deletions")
                    .then().statusCode(200).body("username", contains(victim.username));
            write(keeper.cookies).body("{\"revision\":2}").post(keeperScenario + "/executions").then().statusCode(409);
            reconciler.reconcile();
            projectDeletions.completePending();
            accountDeletions.completePending();
        }

        // Complete deletion: rows, S3 objects and reservation gone; keeper and catalogue intact.
        given().port(port).filter(admin).get("/api/v1/admin/users/deletions").then().statusCode(200).body("", empty());
        deleteAccount(victim.id, 404);
        assertThat(count("SELECT count(*) FROM users WHERE id = " + victim.id)).isZero();
        assertThat(count("SELECT count(*) FROM projects WHERE owner_id = " + victim.id)).isZero();
        assertThat(victimHistory.get()).containsOnly(0L);
        assertThat(storage.get(victimAvatar)).isEmpty();
        assertThat(storage.get(victimStaleAvatar)).isEmpty();
        assertThat(storage.get(victimCover)).isEmpty();
        assertThat(storage.get(victimPrivateCover)).isEmpty();

        assertThat(count("SELECT count(*) FROM users WHERE id = " + keeper.id)).isEqualTo(1);
        assertThat(storage.get(keeperAvatar)).isPresent();
        assertThat(storage.get(keeperCover)).isPresent();
        assertThat(keeperHistory.get()).isEqualTo(keeperRows);
        assertThat(count("SELECT count(*) FROM component_template")).isEqualTo(templatesBefore);
        runToTheEnd(keeper.cookies, keeperScenario);
    }

    @Test
    void deletesAlreadyDeactivatedAccountWithoutAffectingAnotherAccountsActiveExecution() {
        Account deactivated = register("Dormant");
        Account runningOther = register("Other");
        String otherScenario = createScenario(runningOther.cookies, createProject(runningOther.cookies, "Other"),
                "Running");
        run(runningOther.cookies, otherScenario);
        reconciler.reconcile();

        csrf(admin).post("/api/v1/admin/users/" + deactivated.id + "/deactivate").then().statusCode(200);
        deleteAccount(deactivated.id, 202);
        deleteAccount(deactivated.id, 202);

        given().port(port).filter(admin).get("/api/v1/admin/users/deletions")
                .then().statusCode(200)
                .body("username", contains(deactivated.username))
                .body("[0].activeExecution", nullValue());

        projectDeletions.completePending();
        accountDeletions.completePending();

        assertThat(count("SELECT count(*) FROM users WHERE id = " + deactivated.id)).isZero();
        given().port(port).filter(runningOther.cookies).get(otherScenario + "/executions/current")
                .then().statusCode(200).body("phase", equalTo("RUNNING"));

        stop(runningOther.cookies, otherScenario);
        reconciler.reconcile();
    }

    @Test
    void waitsWhenDockerCleanupExhaustsAutomaticRetriesAndFinishesAfterAdminRetry() {
        Account victim = register("Stuck");
        String project = createProject(victim.cookies, "Stuck lab");
        String scenario = createScenario(victim.cookies, project, "Doomed");
        run(victim.cookies, scenario);
        reconciler.reconcile();
        doThrow(new RuntimeEngineException(DOCKER_ERROR)).when(engine).down(any());

        deleteAccount(victim.id, 202);
        advance();
        given().port(port).filter(admin).get("/api/v1/admin/users/deletions")
                .then().statusCode(200)
                .body("[0].error", nullValue())
                .body("[0].activeExecution.cleanupRetryNeeded", equalTo(false));
        advance();
        advance();
        given().port(port).filter(admin).get("/api/v1/admin/users/deletions")
                .then().statusCode(200)
                .body("[0].error", equalTo(DOCKER_ERROR))
                .body("[0].activeExecution.cleanupRetryNeeded", equalTo(true));

        // Even after Docker recovers, exhausted cleanup waits for admin Retry (repeat DELETE).
        doNothing().when(engine).down(any());
        advance();
        given().port(port).filter(admin).get("/api/v1/admin/users/deletions")
                .then().statusCode(200).body("username", contains(victim.username));

        deleteAccount(victim.id, 202);
        given().port(port).filter(admin).get("/api/v1/admin/users/deletions")
                .then().statusCode(200)
                .body("[0].error", nullValue())
                .body("[0].activeExecution.cleanupRetryNeeded", equalTo(false));

        advance();
        given().port(port).filter(admin).get("/api/v1/admin/users/deletions").then().statusCode(200).body("", empty());
        assertThat(count("SELECT count(*) FROM users WHERE id = " + victim.id)).isZero();
    }

    @Test
    void recoversAcrossStorageDatabaseFailuresAndBackendRestartWithoutResumingExperiment() {
        Account victim = register("Recover");
        uploadAvatar(victim);
        String avatar = avatarKey(victim.id);
        String project = createProject(victim.cookies, "Recover lab");
        String scenario = createScenario(victim.cookies, project, "Active");
        // Second scenario in the same project proves COUNT(DISTINCT p.id) = 1 and real scenario error aggregation.
        createScenario(victim.cookies, project, "Second");
        String cover = coverKey(project);
        run(victim.cookies, scenario);
        reconciler.reconcile();
        telemetry.collect();

        deleteAccount(victim.id, 202);

        // Simulate backend restart while experiment is stopping: reconciler interrupts without resuming.
        beans.createBean(ExecutionReconciler.class).reconcile();
        verify(engine, times(1)).up(any(), any());

        // Storage down while removing the project's cover: exposes remainingProjects=1 and scenario INCOMPLETE error.
        doThrow(new StorageUnavailableException(new RuntimeException("s3 cover down")))
                .when(storage).delete(anyString());
        beans.createBean(DeletionService.class).completePending();
        given().port(port).filter(admin).get("/api/v1/admin/users/deletions")
                .then().statusCode(200)
                .body("username", contains(victim.username))
                .body("[0].remainingProjects", equalTo(1))
                .body("[0].error", equalTo(INCOMPLETE));
        assertThat(storage.get(cover)).isPresent();

        // Storage recovers for the cover, then fails while deleting the avatar: keeps the user row with INCOMPLETE.
        doCallRealMethod().when(storage).delete(anyString());
        beans.createBean(DeletionService.class).completePending();
        assertThat(storage.get(cover)).isEmpty();

        doThrow(new StorageUnavailableException(new RuntimeException("s3 down"))).when(storage).delete(anyString());
        accountDeletions.completePending();
        given().port(port).filter(admin).get("/api/v1/admin/users/deletions")
                .then().statusCode(200)
                .body("username", contains(victim.username))
                .body("[0].remainingProjects", equalTo(0))
                .body("[0].error", equalTo(INCOMPLETE));
        assertThat(storage.get(avatar)).isPresent();
        assertThat(count("SELECT count(*) FROM users WHERE id = " + victim.id)).isEqualTo(1);

        // Storage recovers, but database rejects DELETE on users temporarily.
        doCallRealMethod().when(storage).delete(anyString());
        jdbc.execute("""
                CREATE FUNCTION refuse_user_delete() RETURNS TRIGGER LANGUAGE plpgsql AS $$
                BEGIN RAISE EXCEPTION 'injected user delete failure'; END; $$""");
        jdbc.execute("CREATE TRIGGER refuse_user_delete BEFORE DELETE ON users FOR EACH ROW "
                + "EXECUTE FUNCTION refuse_user_delete()");
        accountDeletions.completePending();
        assertThat(count("SELECT count(*) FROM users WHERE id = " + victim.id)).isEqualTo(1);
        jdbc.execute("DROP TRIGGER refuse_user_delete ON users");
        jdbc.execute("DROP FUNCTION refuse_user_delete");

        // Next restart/tick finishes idempotently even though avatar was already removed.
        beans.createBean(AccountDeletionService.class).completePending();
        given().port(port).filter(admin).get("/api/v1/admin/users/deletions").then().statusCode(200).body("", empty());
        assertThat(count("SELECT count(*) FROM users WHERE id = " + victim.id)).isZero();
        assertThat(storage.get(avatar)).isEmpty();
        verify(engine, times(1)).up(any(), any());
    }

    @Test
    void blocksConcurrentProjectCreationAndRunWhileAccountDeletionHoldsTheUserLock() throws Exception {
        Account victim = register("Racing");
        String project = createProject(victim.cookies, "Existing");
        String scenario = createScenario(victim.cookies, project, "Scenario");
        TransactionTemplate transaction = new TransactionTemplate(transactionManager);

        List<CompletableFuture<Integer>> late = transaction.execute(status -> {
            accountDeletions.requestAccountDeletion(victim.id);
            RequestSpecification create = write(victim.cookies).body("{\"name\":\"Late project\"}");
            CompletableFuture<Integer> creating = CompletableFuture
                    .supplyAsync(() -> create.post("/api/v1/projects").statusCode());
            awaitLockWaiters(1);
            RequestSpecification runReq = write(victim.cookies).body("{\"revision\":2}");
            CompletableFuture<Integer> running = CompletableFuture
                    .supplyAsync(() -> runReq.post(scenario + "/executions").statusCode());
            awaitLockWaiters(2);
            RequestSpecification repeatDelete = csrf(admin);
            CompletableFuture<Integer> deleting = CompletableFuture
                    .supplyAsync(() -> repeatDelete.delete("/api/v1/admin/users/" + victim.id).statusCode());
            awaitLockWaiters(3);
            return List.of(creating, running, deleting);
        });

        assertThat(late.get(0).get(10, TimeUnit.SECONDS)).isEqualTo(401);
        assertThat(late.get(1).get(10, TimeUnit.SECONDS)).isEqualTo(401);
        assertThat(late.get(2).get(10, TimeUnit.SECONDS)).isEqualTo(202);
        assertThat(count("SELECT count(*) FROM projects WHERE owner_id = " + victim.id
                + " AND deletion_requested_at IS NULL")).isZero();
        assertThat(count("SELECT count(*) FROM executions WHERE scenario_id = " + id(scenario))).isZero();

        advance();
        assertThat(count("SELECT count(*) FROM users WHERE id = " + victim.id)).isZero();
    }

    private void awaitLockWaiters(int expected) {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
        while (count("SELECT count(*) FROM pg_stat_activity WHERE datname = current_database()"
                + " AND wait_event_type = 'Lock'") < expected) {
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

    private CompletableFuture<Boolean> openStreamAndAwaitClose(CookieFilter cookies, String scenario, long executionId)
            throws Exception {
        String cookieHeader = cookies.getCookieStore().getCookies().stream()
                .map(c -> c.getName() + "=" + c.getValue())
                .reduce((a, b) -> a + "; " + b)
                .orElse("");
        String path = scenario + "/executions/" + executionId + "/events";
        HttpURLConnection connection = (HttpURLConnection) URI.create("http://localhost:" + port + path)
                .toURL().openConnection();
        connection.setRequestProperty("Accept", "text/event-stream");
        connection.setRequestProperty("Cookie", cookieHeader);
        connection.setConnectTimeout(5000);
        connection.setReadTimeout(5000);
        assertThat(connection.getResponseCode()).isEqualTo(200);

        return CompletableFuture.supplyAsync(() -> {
            try (BufferedReader reader = new BufferedReader(
                    new InputStreamReader(connection.getInputStream(), StandardCharsets.UTF_8))) {
                while (reader.readLine() != null) {
                    // Drain until server closes the stream on account deletion.
                }
                return true;
            } catch (Exception exception) {
                return false;
            } finally {
                connection.disconnect();
            }
        });
    }

    private record Account(long id, String username, String email, CookieFilter cookies) {
    }

    private Account register(String displayName) {
        int number = ACCOUNTS.incrementAndGet();
        String username = "deluser_" + number;
        String email = username + "@example.com";
        long id = write(new CookieFilter()).body("""
                {"username":"%s","displayName":"%s","email":"%s","password":"%s"}
                """.formatted(username, displayName, email, USER_PASSWORD))
                .post("/api/v1/users").then().statusCode(201).extract().jsonPath().getLong("id");
        return new Account(id, username, email, login(email, USER_PASSWORD));
    }

    private CookieFilter login(String email, String password) {
        CookieFilter cookies = new CookieFilter();
        write(cookies).body("""
                {"email":"%s","password":"%s"}
                """.formatted(email, password))
                .post("/api/v1/auth/login").then().statusCode(200);
        return cookies;
    }

    private void uploadAvatar(Account account) {
        csrf(account.cookies)
                .multiPart("file", "avatar.png", TestImages.png(256, 256), "image/png")
                .put("/api/v1/users/me/avatar")
                .then().statusCode(200);
    }

    private String createProject(CookieFilter cookies, String name) {
        return "/api/v1/projects/" + write(cookies).body("{\"name\":\"" + name + "\"}")
                .post("/api/v1/projects").then().statusCode(201).extract().jsonPath().getLong("id");
    }

    private void publish(CookieFilter cookies, String project) {
        write(cookies).body("{\"visibility\":\"PUBLIC\"}").put(project + "/visibility").then().statusCode(200);
    }

    private String createScenario(CookieFilter cookies, String project, String name) {
        String scenario = project + "/scenarios/" + write(cookies).body("{\"name\":\"" + name + "\"}")
                .post(project + "/scenarios").then().statusCode(201).extract().jsonPath().getLong("id");
        write(cookies).body(graph(1)).put(scenario + "/graph").then().statusCode(200);
        return scenario;
    }

    private static String graph(int revision) {
        return """
                {"revision":%d,"components":[{"key":"%s","templateKey":"http-service","name":"orders",
                "position":{"x":0,"y":0},"profile":"STATELESS","parameters":{"responseDelayMs":0,
                "responseJitterMs":0,"maxConcurrentRequests":20,"errorRatePercent":0}}],"connections":[]}
                """.formatted(revision, NODE);
    }

    private void deleteAccount(long userId, int status) {
        csrf(admin).delete("/api/v1/admin/users/" + userId).then().statusCode(status);
    }

    private void run(CookieFilter cookies, String scenario) {
        write(cookies).body("{\"revision\":2}").post(scenario + "/executions").then().statusCode(202);
    }

    private void stop(CookieFilter cookies, String scenario) {
        String execution = scenario + "/executions/" + currentId(cookies, scenario);
        csrf(cookies).post(execution + "/stop").then().statusCode(202);
    }

    private void runToTheEnd(CookieFilter cookies, String scenario) {
        run(cookies, scenario);
        reconciler.reconcile();
        telemetry.collect();
        stop(cookies, scenario);
        reconciler.reconcile();
        given().port(port).filter(cookies).get(scenario + "/executions/current")
                .then().statusCode(200).body("phase", equalTo("RELEASED"));
    }

    private long currentId(CookieFilter cookies, String scenario) {
        return given().port(port).filter(cookies).get(scenario + "/executions/current")
                .then().statusCode(200).extract().jsonPath().getLong("id");
    }

    private void advance() {
        reconciler.reconcile();
        projectDeletions.completePending();
        accountDeletions.completePending();
    }

    private String avatarKey(long userId) {
        return jdbc.queryForObject("SELECT avatar_key FROM users WHERE id = " + userId, String.class);
    }

    private String coverKey(String project) {
        return jdbc.queryForObject("SELECT cover_image_key FROM projects WHERE id = " + id(project), String.class);
    }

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

    private RequestSpecification write(CookieFilter cookies) {
        return csrf(cookies).contentType(ContentType.JSON);
    }

    private RequestSpecification csrf(CookieFilter cookies) {
        given().port(port).filter(cookies).get("/api/v1/auth/csrf").then().statusCode(204);
        String token = cookies.getCookieStore().getCookies().stream()
                .filter(cookie -> cookie.getName().equals("XSRF-TOKEN"))
                .findFirst().orElseThrow().getValue();
        return given().port(port).filter(cookies).header("X-XSRF-TOKEN", token);
    }
}
