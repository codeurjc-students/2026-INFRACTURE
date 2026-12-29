package es.codeurjc.infracture.project.api;

import static es.codeurjc.infracture.shared.api.ProblemResponses.problem;
import static io.restassured.RestAssured.given;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.endsWith;
import static org.hamcrest.Matchers.equalTo;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.notNullValue;

import es.codeurjc.infracture.project.application.ScenarioCloneService;
import es.codeurjc.infracture.project.persistence.ProjectRepository;
import es.codeurjc.infracture.project.persistence.ScenarioRepository;
import es.codeurjc.infracture.shared.TestDatabase;
import io.restassured.http.ContentType;
import io.restassured.response.Response;
import java.util.UUID;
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
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@TestPropertySource("classpath:admin-test.properties")
@Testcontainers
class ScenarioCloneApiSystemTests {

    static final TestDatabase testDatabase = TestDatabase.create();

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        testDatabase.register(registry);
    }

    @Container
    static final GenericContainer<?> rustfs = new GenericContainer<>("rustfs/rustfs:1.0.7")
            .withEnv("RUSTFS_ACCESS_KEY", "clone-api-test")
            .withEnv("RUSTFS_SECRET_KEY", "clone-api-test-secret")
            .withExposedPorts(9000)
            .waitingFor(Wait.forHttp("/health").forPort(9000));

    @DynamicPropertySource
    static void storage(DynamicPropertyRegistry registry) {
        registry.add("infracture.storage.endpoint",
                () -> "http://%s:%d".formatted(rustfs.getHost(), rustfs.getMappedPort(9000)));
        registry.add("infracture.storage.access-key", () -> "clone-api-test");
        registry.add("infracture.storage.secret-key", () -> "clone-api-test-secret");
    }

    @LocalServerPort
    private int port;

    @Autowired
    private ScenarioRepository scenarioRepository;

    @Autowired
    private ProjectRepository projectRepository;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @BeforeEach
    void clearData() {
        jdbcTemplate.update("DELETE FROM project_stars");
        jdbcTemplate.update("UPDATE projects SET cover_scenario_id = NULL, cover_image_key = NULL");
        scenarioRepository.deleteAll();
        projectRepository.deleteAll();
        jdbcTemplate.update("UPDATE component_template SET enabled = true");
    }

    @Test
    void duplicatesOwnScenarioAndClonesPublicScenarioWithNewCoverAndUnpublishIndependence() {
        ApiSession alice = ApiSession.signUp(port);
        ApiSession bob = ApiSession.signUp(port);

        long aliceProjectId = createProject(alice, "Cache lab");
        long scenarioId = createScenario(alice, aliceProjectId, "Baseline", "Reads through cache");
        saveCacheGraph(alice, aliceProjectId, scenarioId);

        // Duplicate own scenario into same project with default "(copy)" name.
        Response duplicateResp = alice.write()
                .body("{\"targetProjectId\":" + aliceProjectId + "}")
                .post("/api/v1/projects/" + aliceProjectId + "/scenarios/" + scenarioId + "/clone");
        duplicateResp.then()
                .statusCode(201)
                .body("projectId", equalTo((int) aliceProjectId))
                .body("scenario.name", equalTo("Baseline (copy)"))
                .body("scenario.description", equalTo("Reads through cache"));
        long duplicateId = duplicateResp.jsonPath().getLong("scenario.id");
        assertThat(duplicateResp.getHeader("Location"))
                .endsWith("/api/v1/projects/" + aliceProjectId + "/scenarios/" + duplicateId);

        // Publish Alice's project and star it, then Bob clones the scenario into a new private project.
        alice.write().body("{\"visibility\":\"PUBLIC\"}")
                .put("/api/v1/projects/" + aliceProjectId + "/visibility")
                .then().statusCode(200);
        bob.write().put("/api/v1/projects/" + aliceProjectId + "/star").then().statusCode(200);

        Response cloneResp = bob.write()
                .body("""
                        {
                          "newProjectName": "Bob Cache Copy",
                          "newProjectDescription": "Trying cache-aside",
                          "name": "Baseline",
                          "description": "Reads through cache"
                        }
                        """)
                .post("/api/v1/projects/" + aliceProjectId + "/scenarios/" + scenarioId + "/clone");
        cloneResp.then()
                .statusCode(201)
                .body("scenario.name", equalTo("Baseline"));
        long bobProjectId = cloneResp.jsonPath().getLong("projectId");
        long bobScenarioId = cloneResp.jsonPath().getLong("scenario.id");
        assertThat(cloneResp.getHeader("Location"))
                .endsWith("/api/v1/projects/" + bobProjectId + "/scenarios/" + bobScenarioId);

        // New project is PRIVATE, has 0 stars, and serves its own SVG cover.
        String coverUrl = bob.read().get("/api/v1/projects/" + bobProjectId)
                .then()
                .statusCode(200)
                .body("visibility", equalTo("PRIVATE"))
                .body("starCount", equalTo(0))
                .body("coverScenarioId", equalTo((int) bobScenarioId))
                .body("coverUrl", notNullValue())
                .extract().path("coverUrl");

        bob.read().urlEncodingEnabled(false).get(coverUrl)
                .then()
                .statusCode(200)
                .contentType(containsString("image/svg+xml"))
                .body(containsString("<svg"));

        // Unpublishing Alice's original leaves Bob's copy readable and editable.
        alice.write().body("{\"visibility\":\"PRIVATE\"}")
                .put("/api/v1/projects/" + aliceProjectId + "/visibility")
                .then().statusCode(200);

        bob.read().get("/api/v1/projects/" + bobProjectId + "/scenarios/" + bobScenarioId + "/graph")
                .then()
                .statusCode(200)
                .body("components", hasSize(2))
                .body("connections", hasSize(1))
                .body("workload.profile", equalTo("REPEATED_READ"));
    }

    @Test
    void enforcesPermissionsUniformNotFoundAndRejectsVisitorsAndAdminOnOthersPrivate() {
        ApiSession alice = ApiSession.signUp(port);
        ApiSession bob = ApiSession.signUp(port);
        ApiSession admin = ApiSession.login(port, "admin@example.com", "A secure initial admin 2026!");

        long privateProjectId = createProject(alice, "Private lab");
        long privateScenarioId = createScenario(alice, privateProjectId, "Secret", null);

        // Unauthenticated visitor with valid CSRF receives 401.
        var visitorCookies = new io.restassured.filter.cookie.CookieFilter();
        given().port(port).filter(visitorCookies).get("/api/v1/auth/csrf").then().statusCode(204);
        String visitorCsrf = visitorCookies.getCookieStore().getCookies().stream()
                .filter(cookie -> cookie.getName().equals("XSRF-TOKEN"))
                .findFirst().orElseThrow().getValue();
        given().port(port)
                .filter(visitorCookies)
                .header("X-XSRF-TOKEN", visitorCsrf)
                .contentType(ContentType.JSON)
                .body("{\"newProjectName\":\"Nope\",\"name\":\"Nope\"}")
                .post("/api/v1/projects/" + privateProjectId + "/scenarios/" + privateScenarioId + "/clone")
                .then()
                .statusCode(401);

        // Regular user and ADMIN receive the exact same 404 detail as a nonexistent project.
        bob.write().body("{\"newProjectName\":\"Steal\",\"name\":\"Steal\"}")
                .post("/api/v1/projects/" + privateProjectId + "/scenarios/" + privateScenarioId + "/clone")
                .then()
                .spec(problem(404, ScenarioCloneService.NOT_FOUND_MESSAGE));

        admin.write().body("{\"newProjectName\":\"Admin steal\",\"name\":\"Steal\"}")
                .post("/api/v1/projects/" + privateProjectId + "/scenarios/" + privateScenarioId + "/clone")
                .then()
                .spec(problem(404, ScenarioCloneService.NOT_FOUND_MESSAGE));

        bob.write().body("{\"newProjectName\":\"Missing\",\"name\":\"Missing\"}")
                .post("/api/v1/projects/999999/scenarios/999999/clone")
                .then()
                .spec(problem(404, ScenarioCloneService.NOT_FOUND_MESSAGE));

        // Admin CAN still clone a public scenario like any registered user.
        alice.write().body("{\"visibility\":\"PUBLIC\"}")
                .put("/api/v1/projects/" + privateProjectId + "/visibility")
                .then().statusCode(200);
        admin.write().body("{\"newProjectName\":\"Admin public copy\",\"name\":\"Copy\"}")
                .post("/api/v1/projects/" + privateProjectId + "/scenarios/" + privateScenarioId + "/clone")
                .then()
                .statusCode(201);
    }

    @Test
    void rejectsDisabledComponentTemplateWith409AndUnknownFieldWith400() {
        ApiSession alice = ApiSession.signUp(port);
        ApiSession bob = ApiSession.signUp(port);
        ApiSession admin = ApiSession.login(port, "admin@example.com", "A secure initial admin 2026!");

        long projectId = createProject(alice, "Redis lab");
        long scenarioId = createScenario(alice, projectId, "Uses Redis", null);
        saveCacheGraph(alice, projectId, scenarioId);
        alice.write().body("{\"visibility\":\"PUBLIC\"}")
                .put("/api/v1/projects/" + projectId + "/visibility")
                .then().statusCode(200);

        // Unknown JSON field -> 400.
        bob.write().body("{\"newProjectName\":\"Copy\",\"extra\":true}")
                .post("/api/v1/projects/" + projectId + "/scenarios/" + scenarioId + "/clone")
                .then()
                .statusCode(400);

        // Admin disables Redis template -> 409 Conflict naming Redis, zero projects created for Bob.
        admin.write().body("{\"enabled\":false}")
                .patch("/api/v1/admin/component-templates/redis")
                .then().statusCode(200);

        bob.write().body("{\"newProjectName\":\"Blocked copy\",\"name\":\"Blocked\"}")
                .post("/api/v1/projects/" + projectId + "/scenarios/" + scenarioId + "/clone")
                .then()
                .statusCode(409)
                .body("detail", containsString("Redis"));

        bob.read().get("/api/v1/projects").then().statusCode(200).body("content", hasSize(0));

        // Re-enabling Redis allows the clone to succeed.
        admin.write().body("{\"enabled\":true}")
                .patch("/api/v1/admin/component-templates/redis")
                .then().statusCode(200);

        bob.write().body("{\"newProjectName\":\"Allowed copy\",\"name\":\"Allowed\"}")
                .post("/api/v1/projects/" + projectId + "/scenarios/" + scenarioId + "/clone")
                .then()
                .statusCode(201);
    }

    private long createProject(ApiSession session, String name) {
        return session.write().body("{\"name\":\"" + name + "\"}")
                .post("/api/v1/projects").then().statusCode(201).extract().jsonPath().getLong("id");
    }

    private long createScenario(ApiSession session, long projectId, String name, String description) {
        String body = description == null
                ? "{\"name\":\"" + name + "\"}"
                : "{\"name\":\"" + name + "\",\"description\":\"" + description + "\"}";
        return session.write().body(body)
                .post("/api/v1/projects/" + projectId + "/scenarios")
                .then().statusCode(201).extract().jsonPath().getLong("id");
    }

    private void saveCacheGraph(ApiSession session, long projectId, long scenarioId) {
        UUID apiKey = UUID.randomUUID();
        UUID cacheKey = UUID.randomUUID();
        session.write().body("""
                {
                  "revision": 1,
                  "components": [
                    {
                      "key": "%s",
                      "templateKey": "http-service",
                      "name": "api",
                      "position": {"x": 120, "y": 100},
                      "profile": "CACHE_ASIDE",
                      "parameters": {"responseDelayMs": 20}
                    },
                    {
                      "key": "%s",
                      "templateKey": "redis",
                      "name": "cache",
                      "position": {"x": 360, "y": 100},
                      "profile": "DEFAULT",
                      "parameters": {}
                    }
                  ],
                  "connections": [
                    {"sourceKey": "%s", "port": "cache", "targetKey": "%s"}
                  ],
                  "workload": {
                    "targetKey": "%s",
                    "profile": "REPEATED_READ",
                    "parameters": {"requestsPerSecond": 10},
                    "seed": 42,
                    "position": {"x": 20, "y": 100}
                  }
                }
                """.formatted(apiKey, cacheKey, apiKey, cacheKey, apiKey))
                .put("/api/v1/projects/" + projectId + "/scenarios/" + scenarioId + "/graph")
                .then().statusCode(200);
    }
}
