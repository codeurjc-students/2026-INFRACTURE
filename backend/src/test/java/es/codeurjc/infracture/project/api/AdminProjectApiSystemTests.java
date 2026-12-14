package es.codeurjc.infracture.project.api;

import static es.codeurjc.infracture.shared.api.ProblemResponses.problem;
import static io.restassured.RestAssured.given;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.empty;
import static org.hamcrest.Matchers.equalTo;
import static org.hamcrest.Matchers.greaterThanOrEqualTo;
import static org.hamcrest.Matchers.hasItem;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.not;
import static org.hamcrest.Matchers.notNullValue;
import static org.hamcrest.Matchers.nullValue;
import static org.hamcrest.Matchers.startsWith;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doNothing;
import static org.mockito.Mockito.doThrow;

import es.codeurjc.infracture.execution.application.ExecutionReconciler;
import es.codeurjc.infracture.execution.application.RuntimeEngine;
import es.codeurjc.infracture.execution.application.RuntimeEngineException;
import es.codeurjc.infracture.execution.application.ServiceProbe;
import es.codeurjc.infracture.execution.application.TelemetryCollector;
import es.codeurjc.infracture.identity.application.AccountDeletionService;
import es.codeurjc.infracture.project.application.DeletionService;
import es.codeurjc.infracture.shared.TestDatabase;
import io.restassured.response.Response;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@TestPropertySource(locations = "classpath:admin-test.properties", properties = {
        "infracture.execution.reconciler.enabled=false",
        "infracture.execution.cleanup-retry-pause=0s" })
@Testcontainers
class AdminProjectApiSystemTests {

    private static final String ADMIN_EMAIL = "admin@example.com";
    private static final String ADMIN_PASSWORD = "A secure initial admin 2026!";

    static final TestDatabase testDatabase = TestDatabase.create();

    @Container
    static final GenericContainer<?> rustfs = new GenericContainer<>("rustfs/rustfs:1.0.6")
            .withEnv("RUSTFS_ACCESS_KEY", "admin-project-test")
            .withEnv("RUSTFS_SECRET_KEY", "admin-project-test-secret")
            .withExposedPorts(9000)
            .waitingFor(Wait.forHttp("/health").forPort(9000));

    @DynamicPropertySource
    static void services(DynamicPropertyRegistry registry) {
        testDatabase.register(registry);
        registry.add("infracture.storage.endpoint",
                () -> "http://%s:%d".formatted(rustfs.getHost(), rustfs.getMappedPort(9000)));
        registry.add("infracture.storage.access-key", () -> "admin-project-test");
        registry.add("infracture.storage.secret-key", () -> "admin-project-test-secret");
    }

    @LocalServerPort
    private int port;

    @MockitoBean
    private RuntimeEngine runtime;

    @MockitoBean
    private ServiceProbe serviceProbe;

    @MockitoBean
    private TelemetryCollector telemetryCollector;

    @Autowired
    private ExecutionReconciler reconciler;

    @Autowired
    private DeletionService deletionService;

    @Autowired
    private AccountDeletionService accountDeletionService;

    @Test
    void rejectsVisitorsOrdinaryUsersAndMissingCsrfAcrossAllAdminProjectEndpoints() {
        ApiSession owner = ApiSession.signUp(port);
        long projectId = createProject(owner, "Auth target", "Private");
        long scenarioId = createScenario(owner, projectId, "Scenario 1");
        ApiSession admin = signInAdmin();

        // Visitors -> 401
        given().port(port).get("/api/v1/admin/projects").then().statusCode(401);
        given().port(port).get("/api/v1/admin/projects/deletions").then().statusCode(401);
        given().port(port).get("/api/v1/admin/projects/" + projectId).then().statusCode(401);
        given().port(port).get("/api/v1/admin/projects/" + projectId + "/cover").then().statusCode(401);
        given().port(port).get("/api/v1/admin/projects/" + projectId + "/scenarios").then().statusCode(401);
        given().port(port).get("/api/v1/admin/projects/" + projectId + "/scenarios/" + scenarioId + "/graph")
                .then().statusCode(401);

        // Ordinary user -> 403 on every read and write endpoint
        owner.read().get("/api/v1/admin/projects")
                .then().spec(problem(403, "You do not have permission to perform this action."));
        owner.read().get("/api/v1/admin/projects/deletions")
                .then().spec(problem(403, "You do not have permission to perform this action."));
        owner.read().get("/api/v1/admin/projects/" + projectId)
                .then().spec(problem(403, "You do not have permission to perform this action."));
        owner.read().get("/api/v1/admin/projects/" + projectId + "/cover")
                .then().spec(problem(403, "You do not have permission to perform this action."));
        owner.write().post("/api/v1/admin/projects/" + projectId + "/unpublish")
                .then().spec(problem(403, "You do not have permission to perform this action."));
        owner.write().delete("/api/v1/admin/projects/" + projectId)
                .then().spec(problem(403, "You do not have permission to perform this action."));
        owner.read().get("/api/v1/admin/projects/" + projectId + "/scenarios")
                .then().spec(problem(403, "You do not have permission to perform this action."));
        owner.read().get("/api/v1/admin/projects/" + projectId + "/scenarios/deletions")
                .then().spec(problem(403, "You do not have permission to perform this action."));
        owner.read().get("/api/v1/admin/projects/" + projectId + "/scenarios/" + scenarioId)
                .then().spec(problem(403, "You do not have permission to perform this action."));
        owner.read().get("/api/v1/admin/projects/" + projectId + "/scenarios/" + scenarioId + "/graph")
                .then().spec(problem(403, "You do not have permission to perform this action."));
        owner.write().delete("/api/v1/admin/projects/" + projectId + "/scenarios/" + scenarioId)
                .then().spec(problem(403, "You do not have permission to perform this action."));

        // Admin writes without CSRF token -> 403
        admin.read().post("/api/v1/admin/projects/" + projectId + "/unpublish").then().statusCode(403);
        admin.read().delete("/api/v1/admin/projects/" + projectId).then().statusCode(403);
        admin.read().delete("/api/v1/admin/projects/" + projectId + "/scenarios/" + scenarioId)
                .then().statusCode(403);

        // Invalid query parameters return 400.
        admin.read().queryParam("sort", "bogus").get("/api/v1/admin/projects").then().statusCode(400);
        admin.read().queryParam("visibility", "bogus").get("/api/v1/admin/projects").then().statusCode(400);
        admin.read().queryParam("size", 0).get("/api/v1/admin/projects").then().statusCode(400);
        admin.read().queryParam("size", 101).get("/api/v1/admin/projects").then().statusCode(400);
        admin.read().queryParam("page", -1).get("/api/v1/admin/projects").then().statusCode(400);
    }

    @Test
    void adminListsFiltersInspectsPrivateGraphUnpublishesAndDeletesWithoutTouchingOwnerOrOtherProjects() {
        ApiSession owner = ApiSession.signUp(port);
        String ownerUsername = owner.read().get("/api/v1/users/me").then().statusCode(200)
                .extract().jsonPath().getString("username");
        long privateProjectId = createProject(owner, "Private Vault", "Secret design");
        long privateScenarioId = createScenario(owner, privateProjectId, "Vault Graph");
        saveStatelessGraph(owner, privateProjectId, privateScenarioId, "vault-api");

        long publicProjectId = createProject(owner, "Public Showcase", "Visible in discover");
        long publicFirstScenarioId = createScenario(owner, publicProjectId, "First Scenario");
        long publicSecondScenarioId = createScenario(owner, publicProjectId, "Second Scenario");
        saveStatelessGraph(owner, publicProjectId, publicFirstScenarioId, "public-api");
        publishProject(owner, publicProjectId);

        long keptProjectId = createProject(owner, "Kept Project", "Must survive");
        for (int i = 1; i <= 9; i++) {
            createProject(owner, "Filler " + String.format("%02d", i), null);
        }

        ApiSession admin = signInAdmin();

        // Paginated list with more than 10 projects distinguishes owner and visibility, without exposing email.
        admin.read().get("/api/v1/admin/projects")
                .then().statusCode(200)
                .body("content", hasSize(10))
                .body("page.totalElements", greaterThanOrEqualTo(12))
                .body("content[0].owner.email", nullValue())
                .body("content[0].owner.username", notNullValue())
                .body("content[0].owner.active", equalTo(true));

        admin.read().queryParam("page", 1).queryParam("size", 10)
                .get("/api/v1/admin/projects")
                .then().statusCode(200)
                .body("page.number", equalTo(1))
                .body("content.size()", greaterThanOrEqualTo(2));

        // Search and visibility filter in DB.
        admin.read().queryParam("q", "Vault").queryParam("visibility", "PRIVATE")
                .get("/api/v1/admin/projects")
                .then().statusCode(200)
                .body("content", hasSize(1))
                .body("content[0].id", equalTo((int) privateProjectId))
                .body("content[0].visibility", equalTo("PRIVATE"))
                .body("content[0].owner.username", equalTo(ownerUsername));

        // Admin inspects private project detail, private cover (no-cache, private + CSP), scenarios and read-only
        // graph.
        String coverUrl = admin.read().get("/api/v1/admin/projects/" + privateProjectId)
                .then().statusCode(200)
                .body("visibility", equalTo("PRIVATE"))
                .body("owner.username", equalTo(ownerUsername))
                .body("coverUrl", startsWith("/api/v1/admin/projects/" + privateProjectId + "/cover?v="))
                .extract().path("coverUrl");

        admin.read().get(coverUrl)
                .then().statusCode(200)
                .contentType(containsString("image/svg+xml"))
                .header("Cache-Control", containsString("no-cache"))
                .header("Cache-Control", containsString("private"))
                .header("Content-Security-Policy", containsString("sandbox"))
                .header("X-Content-Type-Options", equalTo("nosniff"));

        admin.read().get("/api/v1/admin/projects/" + privateProjectId + "/scenarios")
                .then().statusCode(200)
                .body("content", hasSize(1))
                .body("content[0].name", equalTo("Vault Graph"));

        admin.read().get("/api/v1/admin/projects/" + privateProjectId + "/scenarios/" + privateScenarioId + "/graph")
                .then().statusCode(200)
                .body("revision", equalTo(2))
                .body("components", hasSize(1))
                .body("components[0].name", equalTo("vault-api"));

        // Mismatched project/scenario path returns 404.
        admin.read().get("/api/v1/admin/projects/" + privateProjectId + "/scenarios/" + publicFirstScenarioId)
                .then().statusCode(404);
        admin.read().get(
                "/api/v1/admin/projects/" + privateProjectId + "/scenarios/" + publicFirstScenarioId + "/graph")
                .then().statusCode(404);

        // Unpublish removes project from Discover without deactivating owner, and ignores manipulated payload.
        given().port(port).get("/api/v1/public/projects/" + publicProjectId).then().statusCode(200);
        admin.write()
                .body("""
                        {"visibility":"PUBLIC","ownerId":1,"role":"ADMIN"}
                        """)
                .post("/api/v1/admin/projects/" + publicProjectId + "/unpublish")
                .then().statusCode(200)
                .body("visibility", equalTo("PRIVATE"))
                .body("publishedAt", nullValue())
                .body("owner.username", equalTo(ownerUsername));
        given().port(port).get("/api/v1/public/projects/" + publicProjectId).then().statusCode(404);

        // Unpublish is idempotent and owner account remains active and able to use own projects.
        admin.write().post("/api/v1/admin/projects/" + publicProjectId + "/unpublish")
                .then().statusCode(200)
                .body("visibility", equalTo("PRIVATE"));
        owner.read().get("/api/v1/projects/" + publicProjectId)
                .then().statusCode(200)
                .body("visibility", equalTo("PRIVATE"));

        // Admin deletes cover scenario -> cover switches to oldest remaining scenario.
        admin.write().delete("/api/v1/admin/projects/" + publicProjectId + "/scenarios/" + publicFirstScenarioId)
                .then().statusCode(202);
        admin.read().get("/api/v1/admin/projects/" + publicProjectId)
                .then().statusCode(200)
                .body("coverScenarioId", equalTo((int) publicSecondScenarioId));
        admin.read().get("/api/v1/admin/projects/" + publicProjectId + "/scenarios/deletions")
                .then().statusCode(200)
                .body("id", hasItem((int) publicFirstScenarioId));
        deletionService.completePending();
        admin.read().get("/api/v1/admin/projects/" + publicProjectId + "/scenarios/deletions")
                .then().statusCode(200)
                .body("$", empty());

        // Admin deletes private project -> owner account and other projects stay untouched.
        admin.write().delete("/api/v1/admin/projects/" + privateProjectId)
                .then().statusCode(202);
        admin.read().get("/api/v1/admin/projects/" + privateProjectId).then().statusCode(404);
        admin.read().get("/api/v1/admin/projects/deletions")
                .then().statusCode(200)
                .body("id", hasItem((int) privateProjectId))
                .body("ownerUsername", hasItem(ownerUsername));
        deletionService.completePending();
        admin.read().get("/api/v1/admin/projects/deletions")
                .then().statusCode(200)
                .body("id", not(hasItem((int) privateProjectId)));
        owner.read().get("/api/v1/projects/" + keptProjectId)
                .then().statusCode(200)
                .body("name", equalTo("Kept Project"));
    }

    @Test
    void deniesAdminEditAndAllOthersExecutionObservationAndHistoryRoutesIncludingDuringActiveRun() {
        ApiSession owner = ApiSession.signUp(port);
        long projectId = createProject(owner, "Exec Project", "Private");
        long scenarioId = createScenario(owner, projectId, "Running Scenario");
        saveStatelessGraph(owner, projectId, scenarioId, "exec-api");
        ApiSession admin = signInAdmin();

        // Admin cannot edit project/scenario/graph in admin routes even while idle (405).
        assertAdminEditMethodsRejected(admin, projectId, scenarioId);

        // Owner starts an execution (stays RESERVED because reconciler loop is disabled).
        long executionId = owner.write()
                .body(Map.of("revision", 2))
                .post("/api/v1/projects/" + projectId + "/scenarios/" + scenarioId + "/executions")
                .then().statusCode(202)
                .extract().jsonPath().getLong("id");

        // Admin still cannot edit via admin routes during active reservation (405), and DB stays untouched.
        assertAdminEditMethodsRejected(admin, projectId, scenarioId);
        owner.read().get("/api/v1/projects/" + projectId)
                .then().statusCode(200)
                .body("name", equalTo("Exec Project"))
                .body("visibility", equalTo("PRIVATE"));
        owner.read().get("/api/v1/projects/" + projectId + "/scenarios/" + scenarioId)
                .then().statusCode(200)
                .body("name", equalTo("Running Scenario"))
                .body("revision", equalTo(2));
        owner.read().get("/api/v1/projects/" + projectId + "/scenarios/" + scenarioId + "/graph")
                .then().statusCode(200)
                .body("revision", equalTo(2))
                .body("components[0].name", equalTo("exec-api"));

        // Admin cannot use ANY owner project, scenario, execution, SSE, event-page, metrics or history route -> 404.
        admin.write()
                .body(Map.of("name", "Hijacked", "description", "No"))
                .put("/api/v1/projects/" + projectId).then().statusCode(404);
        admin.write()
                .body(Map.of("visibility", "PUBLIC"))
                .put("/api/v1/projects/" + projectId + "/visibility").then().statusCode(404);
        admin.write()
                .body(Map.of("scenarioId", scenarioId))
                .put("/api/v1/projects/" + projectId + "/cover-scenario").then().statusCode(404);
        admin.write()
                .body(Map.of("name", "Hijacked", "description", "No"))
                .put("/api/v1/projects/" + projectId + "/scenarios/" + scenarioId).then().statusCode(404);
        admin.write()
                .body(Map.of("revision", 2, "components", List.of(), "connections", List.of()))
                .put("/api/v1/projects/" + projectId + "/scenarios/" + scenarioId + "/graph").then().statusCode(404);

        String execBase = "/api/v1/projects/" + projectId + "/scenarios/" + scenarioId + "/executions";
        admin.write()
                .body(Map.of("revision", 2))
                .post(execBase).then().statusCode(404);
        admin.write().post(execBase + "/" + executionId + "/stop").then().statusCode(404);
        admin.read().get(execBase + "/current").then().statusCode(404);
        admin.read().get(execBase + "/" + executionId).then().statusCode(404);
        admin.read().get(execBase + "/" + executionId + "/events").then().statusCode(404);
        admin.read().get(execBase + "/" + executionId + "/event-page").then().statusCode(404);
        admin.read().get(execBase + "/" + executionId + "/metrics").then().statusCode(404);

        // History listing filtered by another user's scenarioId returns 200 with empty page.
        admin.read().queryParam("scenarioId", scenarioId).get("/api/v1/executions")
                .then().statusCode(200)
                .body("content", empty())
                .body("page.totalElements", equalTo(0));

        // Clean up the reserved execution via admin recoverable deletion of the scenario.
        admin.write().delete("/api/v1/admin/projects/" + projectId + "/scenarios/" + scenarioId)
                .then().statusCode(202);
        reconciler.reconcile();
        deletionService.completePending();
        admin.read().get("/api/v1/admin/projects/" + projectId + "/scenarios/deletions")
                .then().statusCode(200)
                .body("$", empty());
    }

    @Test
    void handlesInactiveOwnerUnpublishReactivationAndDeletionWithoutModifyingAccount() {
        ApiSession owner = ApiSession.signUp(port);
        long ownerId = owner.read().get("/api/v1/users/me").then().statusCode(200).extract().jsonPath().getLong("id");
        long publicProjectId = createProject(owner, "Was Public", "Will be unpublished");
        publishProject(owner, publicProjectId);
        long doomedProjectId = createProject(owner, "Deleted While Inactive", "Gone");
        createScenario(owner, doomedProjectId, "Dormant Scenario");

        ApiSession admin = signInAdmin();
        admin.write().post("/api/v1/admin/users/" + ownerId + "/deactivate").then().statusCode(200);

        // Admin unpublishes and deletes projects of the inactive owner without needing reactivation.
        admin.write().post("/api/v1/admin/projects/" + publicProjectId + "/unpublish")
                .then().statusCode(200)
                .body("visibility", equalTo("PRIVATE"))
                .body("owner.active", equalTo(false));
        admin.write().delete("/api/v1/admin/projects/" + doomedProjectId).then().statusCode(202);
        deletionService.completePending();

        // Account stays intact (inactive) and once reactivated the unpublished project remains PRIVATE.
        admin.read().get("/api/v1/admin/users/" + ownerId)
                .then().statusCode(200)
                .body("active", equalTo(false));
        admin.write().post("/api/v1/admin/users/" + ownerId + "/reactivate")
                .then().statusCode(200)
                .body("active", equalTo(true));
        given().port(port).get("/api/v1/public/projects/" + publicProjectId).then().statusCode(404);
        admin.read().get("/api/v1/admin/projects/" + publicProjectId)
                .then().statusCode(200)
                .body("visibility", equalTo("PRIVATE"));
    }

    @Test
    void concurrentAdminDeletionWithOwnerRunAndOwnerEditEndsCleanlyWithoutDeadlocks() throws Exception {
        ApiSession owner = ApiSession.signUp(port);
        String ownerEmail = owner.read().get("/api/v1/users/me").then().statusCode(200)
                .extract().jsonPath().getString("email");
        ApiSession ownerSecondTab = ApiSession.login(port, ownerEmail, "A secure integration password 2026!");
        long projectId = createProject(owner, "Race Project", "Concurrent");
        long scenarioId = createScenario(owner, projectId, "Race Scenario");
        saveStatelessGraph(owner, projectId, scenarioId, "race-api");
        ApiSession admin = signInAdmin();

        ExecutorService pool = Executors.newFixedThreadPool(3);
        try {
            CountDownLatch ready = new CountDownLatch(3);
            CountDownLatch go = new CountDownLatch(1);

            Future<Integer> adminDelete = pool.submit(() -> {
                ready.countDown();
                go.await(5, TimeUnit.SECONDS);
                return admin.write().delete("/api/v1/admin/projects/" + projectId)
                        .then().extract().statusCode();
            });
            Future<Integer> ownerRun = pool.submit(() -> {
                ready.countDown();
                go.await(5, TimeUnit.SECONDS);
                return owner.write()
                        .body(Map.of("revision", 2))
                        .post("/api/v1/projects/" + projectId + "/scenarios/" + scenarioId + "/executions")
                        .then().extract().statusCode();
            });
            Future<Integer> ownerEdit = pool.submit(() -> {
                ready.countDown();
                go.await(5, TimeUnit.SECONDS);
                return ownerSecondTab.write()
                        .body(Map.of("name", "Renamed", "description", "During race"))
                        .put("/api/v1/projects/" + projectId)
                        .then().extract().statusCode();
            });

            assertThat(ready.await(5, TimeUnit.SECONDS)).isTrue();
            go.countDown();

            int deleteStatus = adminDelete.get(15, TimeUnit.SECONDS);
            int runStatus = ownerRun.get(15, TimeUnit.SECONDS);
            int editStatus = ownerEdit.get(15, TimeUnit.SECONDS);

            assertThat(deleteStatus).isEqualTo(202);
            assertThat(runStatus).isIn(202, 404);
            assertThat(editStatus).isIn(200, 404);

            // Regardless of ordering, reconciling and completing deletions leaves no leaked execution or project.
            reconciler.reconcile();
            deletionService.completePending();
            reconciler.reconcile();
            deletionService.completePending();

            admin.read().get("/api/v1/admin/projects/" + projectId).then().statusCode(404);
            admin.read().get("/api/v1/admin/projects/deletions")
                    .then().statusCode(200)
                    .body("id", not(hasItem((int) projectId)));
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void concurrentAdminProjectDeletionAndAdminAccountDeletionCompleteWithoutDeadlock() throws Exception {
        ApiSession owner = ApiSession.signUp(port);
        long ownerId = owner.read().get("/api/v1/users/me").then().statusCode(200).extract().jsonPath().getLong("id");
        long projectId = createProject(owner, "Dual Delete", null);
        createScenario(owner, projectId, "S1");
        ApiSession admin = signInAdmin();
        // Each write renews the CSRF token of its session, so concurrent ones need their own.
        ApiSession adminSecondTab = signInAdmin();

        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            CountDownLatch ready = new CountDownLatch(2);
            CountDownLatch go = new CountDownLatch(1);

            Future<Integer> projectDelete = pool.submit(() -> {
                ready.countDown();
                go.await(5, TimeUnit.SECONDS);
                return admin.write().delete("/api/v1/admin/projects/" + projectId)
                        .then().extract().statusCode();
            });
            Future<Integer> accountDelete = pool.submit(() -> {
                ready.countDown();
                go.await(5, TimeUnit.SECONDS);
                return adminSecondTab.write().delete("/api/v1/admin/users/" + ownerId)
                        .then().extract().statusCode();
            });

            assertThat(ready.await(5, TimeUnit.SECONDS)).isTrue();
            go.countDown();

            assertThat(projectDelete.get(15, TimeUnit.SECONDS)).isIn(202, 404);
            assertThat(accountDelete.get(15, TimeUnit.SECONDS)).isEqualTo(202);

            // Projects of a deleting account do not appear in /api/v1/admin/projects/deletions.
            admin.read().get("/api/v1/admin/projects/deletions")
                    .then().statusCode(200)
                    .body("id", not(hasItem((int) projectId)));
            deletionService.completePending();
            accountDeletionService.completePending();
            admin.read().get("/api/v1/admin/users/" + ownerId).then().statusCode(404);
            admin.read().get("/api/v1/admin/projects/" + projectId).then().statusCode(404);
            admin.read().get("/api/v1/admin/users/deletions")
                    .then().statusCode(200)
                    .body("id", not(hasItem((int) ownerId)));
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void adminRetriesBlockedProjectCleanupForInactiveOwnerAndCompletesDeletion() {
        ApiSession owner = ApiSession.signUp(port);
        long ownerId = owner.read().get("/api/v1/users/me").then().statusCode(200).extract().jsonPath().getLong("id");
        String ownerUsername = owner.read().get("/api/v1/users/me").then().statusCode(200)
                .extract().jsonPath().getString("username");
        long projectId = createProject(owner, "Stuck Cleanup Lab", "Active run");
        long scenarioId = createScenario(owner, projectId, "Busy Scenario");
        saveStatelessGraph(owner, projectId, scenarioId, "busy-api");
        owner.write().body(Map.of("revision", 2))
                .post("/api/v1/projects/" + projectId + "/scenarios/" + scenarioId + "/executions")
                .then().statusCode(202);
        reconciler.reconcile();

        ApiSession admin = signInAdmin();
        String dockerError = "docker volume rm failed: volume is in use";
        doThrow(new RuntimeEngineException(dockerError)).when(runtime).down(any());

        try {
            // Deactivate owner (starts STOPPING) and delete the project as admin while cleanup is blocked.
            admin.write().post("/api/v1/admin/users/" + ownerId + "/deactivate").then().statusCode(200);
            admin.write().delete("/api/v1/admin/projects/" + projectId).then().statusCode(202);

            // Exhaust the 3 cleanup attempts so the deletion reports the diagnostic error in /admin/projects/deletions.
            for (int i = 0; i < 3; i++) {
                reconciler.reconcile();
                deletionService.completePending();
            }

            admin.read().get("/api/v1/admin/projects/deletions")
                    .then().statusCode(200)
                    .body("find { it.id == " + projectId + " }.ownerUsername", equalTo(ownerUsername))
                    .body("find { it.id == " + projectId + " }.error", equalTo(dockerError));

            // Once Docker stops failing, repeating DELETE as admin unlocks cleanup and completes deletion.
            doNothing().when(runtime).down(any());
            reconciler.reconcile();
            deletionService.completePending();
            admin.read().get("/api/v1/admin/projects/deletions")
                    .then().statusCode(200)
                    .body("id", hasItem((int) projectId));

            admin.write().delete("/api/v1/admin/projects/" + projectId).then().statusCode(202);
            reconciler.reconcile();
            deletionService.completePending();

            admin.read().get("/api/v1/admin/projects/deletions")
                    .then().statusCode(200)
                    .body("id", not(hasItem((int) projectId)));
            admin.read().get("/api/v1/admin/users/" + ownerId)
                    .then().statusCode(200)
                    .body("active", equalTo(false));
        } finally {
            doNothing().when(runtime).down(any());
        }
    }

    private void assertAdminEditMethodsRejected(ApiSession admin, long projectId, long scenarioId) {
        admin.write()
                .body(Map.of("name", "Edited", "description", "No"))
                .put("/api/v1/admin/projects/" + projectId).then().statusCode(405);
        admin.write()
                .body(Map.of("name", "Edited"))
                .patch("/api/v1/admin/projects/" + projectId).then().statusCode(405);
        admin.write()
                .body(Map.of("name", "Edited", "description", "No"))
                .put("/api/v1/admin/projects/" + projectId + "/scenarios/" + scenarioId).then().statusCode(405);
        admin.write()
                .body(Map.of("name", "Edited"))
                .patch("/api/v1/admin/projects/" + projectId + "/scenarios/" + scenarioId).then().statusCode(405);
        admin.write()
                .body(Map.of("revision", 2, "components", List.of(), "connections", List.of()))
                .put("/api/v1/admin/projects/" + projectId + "/scenarios/" + scenarioId + "/graph")
                .then().statusCode(405);
    }

    private ApiSession signInAdmin() {
        return ApiSession.login(port, ADMIN_EMAIL, ADMIN_PASSWORD);
    }

    private long createProject(ApiSession session, String name, String description) {
        Response response = session.write()
                .body(description == null ? Map.of("name", name) : Map.of("name", name, "description", description))
                .post("/api/v1/projects");
        response.then().statusCode(201);
        return response.jsonPath().getLong("id");
    }

    private long createScenario(ApiSession session, long projectId, String name) {
        Response response = session.write()
                .body(Map.of("name", name))
                .post("/api/v1/projects/" + projectId + "/scenarios");
        response.then().statusCode(201);
        return response.jsonPath().getLong("id");
    }

    private void publishProject(ApiSession session, long projectId) {
        session.write()
                .body(Map.of("visibility", "PUBLIC"))
                .put("/api/v1/projects/" + projectId + "/visibility")
                .then().statusCode(200);
    }

    private void saveStatelessGraph(ApiSession session, long projectId, long scenarioId, String componentName) {
        session.write()
                .body(Map.of(
                        "revision", 1,
                        "components", List.of(Map.of(
                                "key", UUID.randomUUID().toString(),
                                "templateKey", "http-service",
                                "name", componentName,
                                "position", Map.of("x", 120, "y", 120),
                                "profile", "STATELESS",
                                "parameters", Map.of(
                                        "responseDelayMs", 0,
                                        "responseJitterMs", 0,
                                        "maxConcurrentRequests", 20,
                                        "errorRatePercent", 0))),
                        "connections", List.of()))
                .put("/api/v1/projects/" + projectId + "/scenarios/" + scenarioId + "/graph")
                .then().statusCode(200);
    }
}
