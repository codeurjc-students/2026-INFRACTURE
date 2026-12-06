package es.codeurjc.infracture.project.api;

import static es.codeurjc.infracture.shared.api.ProblemResponses.problem;
import static io.restassured.RestAssured.given;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.anyOf;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.equalTo;
import static org.hamcrest.Matchers.hasKey;
import static org.hamcrest.Matchers.matchesPattern;
import static org.hamcrest.Matchers.not;
import static org.hamcrest.Matchers.nullValue;

import es.codeurjc.infracture.InfractureBackendApplication;
import es.codeurjc.infracture.identity.TestImages;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.persistence.UserRepository;
import es.codeurjc.infracture.project.application.ProjectCoverService;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.persistence.ProjectRepository;
import es.codeurjc.infracture.project.persistence.ScenarioRepository;
import es.codeurjc.infracture.shared.storage.ObjectStorage;
import io.restassured.http.ContentType;
import io.restassured.response.Response;
import java.util.Arrays;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@TestPropertySource("classpath:admin-test.properties")
@Testcontainers
class ProjectCoverApiSystemTests {

    @Container
    @ServiceConnection
    static final PostgreSQLContainer postgres = new PostgreSQLContainer("postgres:18.7-alpine");

    @Container
    static final GenericContainer<?> rustfs = new GenericContainer<>("rustfs/rustfs:1.0.6")
            .withEnv("RUSTFS_ACCESS_KEY", "cover-api-test")
            .withEnv("RUSTFS_SECRET_KEY", "cover-api-test-secret")
            .withExposedPorts(9000)
            .waitingFor(Wait.forHttp("/health").forPort(9000));

    @DynamicPropertySource
    static void storage(DynamicPropertyRegistry registry) {
        registry.add("infracture.storage.endpoint",
                () -> "http://%s:%d".formatted(rustfs.getHost(), rustfs.getMappedPort(9000)));
        registry.add("infracture.storage.access-key", () -> "cover-api-test");
        registry.add("infracture.storage.secret-key", () -> "cover-api-test-secret");
    }

    @LocalServerPort
    private int port;

    @Autowired
    private ProjectRepository projectRepository;

    @Autowired
    private ScenarioRepository scenarioRepository;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private ObjectStorage storage;

    @Autowired
    private ProjectCoverService coverService;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @BeforeEach
    void clearProjects() {
        jdbcTemplate.update("UPDATE projects SET cover_scenario_id = NULL, cover_image_key = NULL");
        scenarioRepository.deleteAllInBatch();
        projectRepository.deleteAllInBatch();
    }

    @Test
    void selectsFirstScenarioByDefaultGeneratesCoverOnSelectedSaveSwitchesCoverAndClearsWhenEmpty() {
        ApiSession alice = ApiSession.signUp(port);
        long projectId = createProject(alice, "Cover lab");

        // No scenarios yet -> no cover scenario and no cover image.
        alice.read().get("/api/v1/projects/" + projectId)
                .then().statusCode(200)
                .body("coverScenarioId", nullValue())
                .body("coverUrl", nullValue());
        alice.read().get("/api/v1/projects/" + projectId + "/cover")
                .then().spec(problem(404, "Project has no cover"));

        // Creating first scenario selects it automatically; empty scenario still has no image (logo fallback).
        long firstId = createScenario(alice, projectId, "First scenario");
        long secondId = createScenario(alice, projectId, "Second scenario");

        alice.read().get("/api/v1/projects/" + projectId)
                .then().statusCode(200)
                .body("coverScenarioId", equalTo((int) firstId))
                .body("coverUrl", nullValue());

        // Saving a non-selected scenario does not generate or alter the cover.
        saveGraph(alice, projectId, secondId, 1,
                singleNode(1, UUID.randomUUID(), "http-service", "second-api", 80, 120));
        alice.read().get("/api/v1/projects/" + projectId)
                .then().statusCode(200)
                .body("coverScenarioId", equalTo((int) firstId))
                .body("coverUrl", nullValue());

        // Saving the selected scenario generates a persisted-graph PNG thumbnail.
        UUID apiKey = UUID.randomUUID();
        UUID cacheKey = UUID.randomUUID();
        saveGraph(alice, projectId, firstId, 1, twoNodesWithConnection(apiKey, cacheKey));

        String firstCoverUrl = alice.read().get("/api/v1/projects/" + projectId)
                .then().statusCode(200)
                .body("coverScenarioId", equalTo((int) firstId))
                .body("coverUrl", matchesPattern("/api/v1/projects/" + projectId + "/cover\\?v=[0-9a-f-]{36}"))
                .body("$", not(hasKey("coverImageKey")))
                .extract().path("coverUrl");

        Response firstImage = alice.read().urlEncodingEnabled(false).get(firstCoverUrl);
        firstImage.then().statusCode(200)
                .contentType(containsString("image/svg+xml"))
                .header("Cache-Control", containsString("immutable"))
                .header("Content-Security-Policy", containsString("sandbox"))
                .header("X-Content-Type-Options", equalTo("nosniff"));
        assertThat(firstImage.asString())
                .startsWith("<svg ")
                .contains("prefers-color-scheme: dark")
                .contains("orders-api")
                .contains("orders-cache");

        alice.read().get("/api/v1/projects/" + projectId + "/cover")
                .then().statusCode(200)
                .header("Cache-Control", containsString("no-cache"));

        // Saving the non-selected scenario again still preserves the selected scenario's cover.
        saveGraph(alice, projectId, secondId, 2, singleNode(2, UUID.randomUUID(), "redis", "cache-only", 240, 200));
        alice.read().get("/api/v1/projects/" + projectId)
                .then().statusCode(200)
                .body("coverUrl", equalTo(firstCoverUrl));

        // Selecting the second scenario as cover persists selection, regenerates thumbnail and deletes old object.
        String secondCoverUrl = alice.write().body("{\"scenarioId\":" + secondId + "}")
                .put("/api/v1/projects/" + projectId + "/cover-scenario")
                .then().statusCode(200)
                .body("coverScenarioId", equalTo((int) secondId))
                .body("coverUrl", matchesPattern("/api/v1/projects/" + projectId + "/cover\\?v=[0-9a-f-]{36}"))
                .extract().path("coverUrl");

        assertThat(secondCoverUrl).isNotEqualTo(firstCoverUrl);
        byte[] secondBytes = alice.read().urlEncodingEnabled(false).get(secondCoverUrl).then().statusCode(200)
                .extract().asByteArray();
        assertThat(Arrays.equals(firstImage.asByteArray(), secondBytes)).isFalse();
        assertThat(storage.keys("covers/" + projectId + "/"))
                .containsExactly(projectRepository.findById(projectId).orElseThrow().getCoverImageKey());

        // Emptying the selected scenario clears the cover image back to logo fallback.
        saveGraph(alice, projectId, secondId, 3,
                "{\"revision\":3,\"components\":[],\"connections\":[],\"workload\":null}");
        alice.read().get("/api/v1/projects/" + projectId)
                .then().statusCode(200)
                .body("coverScenarioId", equalTo((int) secondId))
                .body("coverUrl", nullValue());
        alice.read().get("/api/v1/projects/" + projectId + "/cover").then().statusCode(404);
        assertThat(storage.keys("covers/" + projectId + "/")).isEmpty();
    }

    @Test
    void enforcesPrivateAndPublicCoverPermissionsAndRejectsInvalidOrUploadRequests() {
        ApiSession alice = ApiSession.signUp(port);
        ApiSession bob = ApiSession.signUp(port);
        ApiSession admin = ApiSession.login(port, "admin@example.com", "A secure initial admin 2026!");

        long projectId = createProject(alice, "Auth cover lab");
        long scenarioId = createScenario(alice, projectId, "Main");
        long bobProjectId = createProject(bob, "Bob lab");
        long bobScenarioId = createScenario(bob, bobProjectId, "Bob scenario");
        saveGraph(alice, projectId, scenarioId, 1, singleNode(1, UUID.randomUUID(), "http-service", "api", 0, 0));

        // Private project: only owner reads cover; other users and visitors are denied.
        bob.read().get("/api/v1/projects/" + projectId + "/cover").then().spec(problem(404, "Project not found"));
        given().port(port).get("/api/v1/projects/" + projectId + "/cover").then().statusCode(401);
        given().port(port).get("/api/v1/public/projects/" + projectId + "/cover")
                .then().spec(problem(404, "Project not found"));

        // Non-owners and invalid payloads cannot select cover scenario; no upload flow exists on /cover.
        bob.write().body("{\"scenarioId\":" + scenarioId + "}")
                .put("/api/v1/projects/" + projectId + "/cover-scenario")
                .then().spec(problem(404, "Project not found"));
        admin.write().body("{\"scenarioId\":" + scenarioId + "}")
                .put("/api/v1/projects/" + projectId + "/cover-scenario")
                .then().spec(problem(404, "Project not found"));
        alice.write().body("{\"scenarioId\":" + bobScenarioId + "}")
                .put("/api/v1/projects/" + projectId + "/cover-scenario")
                .then().spec(problem(404, "Scenario not found"));
        alice.write().body("{\"scenarioId\":null}")
                .put("/api/v1/projects/" + projectId + "/cover-scenario")
                .then().spec(problem(400, "Cover scenario id is required"));
        alice.write().body("{\"scenarioId\":" + scenarioId + ",\"coverImageKey\":\"avatars/1/hack.png\"}")
                .put("/api/v1/projects/" + projectId + "/cover-scenario")
                .then().statusCode(400);
        alice.write().body("{}").put("/api/v1/projects/" + projectId + "/cover").then().statusCode(405);
        given().port(port).contentType(ContentType.JSON).body("{\"scenarioId\":" + scenarioId + "}")
                .put("/api/v1/projects/" + projectId + "/cover-scenario")
                .then().statusCode(anyOf(equalTo(401), equalTo(403)));

        // Publishing exposes public cover URL and serves PNG with no-cache.
        alice.write().body("{\"visibility\":\"PUBLIC\"}")
                .put("/api/v1/projects/" + projectId + "/visibility").then().statusCode(200);

        String publicCoverUrl = given().port(port).get("/api/v1/public/projects/" + projectId)
                .then().statusCode(200)
                .body("coverUrl", matchesPattern("/api/v1/public/projects/" + projectId + "/cover\\?v=[0-9a-f-]{36}"))
                .body("$", not(hasKey("coverImageKey")))
                .extract().path("coverUrl");
        given().port(port).urlEncodingEnabled(false).get(publicCoverUrl)
                .then().statusCode(200)
                .contentType(containsString("image/svg+xml"))
                .header("Cache-Control", containsString("no-cache"))
                .header("Content-Security-Policy", containsString("sandbox"))
                .header("X-Content-Type-Options", equalTo("nosniff"));

        // Deactivating the owner hides the public cover immediately.
        Project saved = projectRepository.findById(projectId).orElseThrow();
        User owner = userRepository.findById(saved.getOwner().getId()).orElseThrow();
        owner.setActive(false);
        userRepository.saveAndFlush(owner);
        given().port(port).urlEncodingEnabled(false).get(publicCoverUrl)
                .then().spec(problem(404, "Project not found"));

        owner.setActive(true);
        userRepository.saveAndFlush(owner);
        given().port(port).urlEncodingEnabled(false).get(publicCoverUrl).then().statusCode(200);

        // Making the project private hides the public cover immediately.
        alice.write().body("{\"visibility\":\"PRIVATE\"}")
                .put("/api/v1/projects/" + projectId + "/visibility").then().statusCode(200);
        given().port(port).urlEncodingEnabled(false).get(publicCoverUrl)
                .then().spec(problem(404, "Project not found"));
    }

    @Test
    void startupOrphanCleanupRemovesOnlyUnusedCoverObjectsAndLeavesAvatarsUntouched() {
        ApiSession alice = ApiSession.signUp(port);
        long projectId = createProject(alice, "Orphan lab");
        long scenarioId = createScenario(alice, projectId, "Main");
        saveGraph(alice, projectId, scenarioId, 1, singleNode(1, UUID.randomUUID(), "http-service", "api", 0, 0));

        String validCoverKey = projectRepository.findById(projectId).orElseThrow().getCoverImageKey();
        storage.put("covers/999999/leftover.png", TestImages.png(200, 200), "image/png");
        storage.put("avatars/999999/keep-avatar.png", TestImages.png(200, 200), "image/png");

        coverService.afterSingletonsInstantiated();

        assertThat(storage.keys("covers/999999/")).isEmpty();
        assertThat(storage.keys("covers/" + projectId + "/")).containsExactly(validCoverKey);
        assertThat(storage.keys("avatars/999999/")).containsExactly("avatars/999999/keep-avatar.png");
    }

    @Test
    void coverSelectionAndThumbnailSurviveBackendRestart() {
        ApiSession alice = ApiSession.signUp(port);
        long projectId = createProject(alice, "Restart cover lab");
        long firstId = createScenario(alice, projectId, "First");
        long secondId = createScenario(alice, projectId, "Second");
        saveGraph(alice, projectId, secondId, 1, singleNode(1, UUID.randomUUID(), "http-service", "api", 80, 120));

        String coverUrl = alice.write().body("{\"scenarioId\":" + secondId + "}")
                .put("/api/v1/projects/" + projectId + "/cover-scenario")
                .then().statusCode(200).extract().path("coverUrl");
        byte[] beforeRestart = alice.read().urlEncodingEnabled(false).get(coverUrl)
                .then().statusCode(200).contentType(containsString("image/svg+xml")).extract().asByteArray();
        alice.write().body("{\"visibility\":\"PUBLIC\"}")
                .put("/api/v1/projects/" + projectId + "/visibility").then().statusCode(200);

        // Boot a fresh backend instance against the same PostgreSQL and RustFS containers (runs startup sweep too).
        try (ConfigurableApplicationContext restarted = new SpringApplicationBuilder(InfractureBackendApplication.class)
                .run(
                        "--server.port=0",
                        "--spring.datasource.url=" + postgres.getJdbcUrl(),
                        "--spring.datasource.username=" + postgres.getUsername(),
                        "--spring.datasource.password=" + postgres.getPassword(),
                        "--infracture.storage.endpoint=http://%s:%d".formatted(rustfs.getHost(),
                                rustfs.getMappedPort(9000)),
                        "--infracture.storage.access-key=cover-api-test",
                        "--infracture.storage.secret-key=cover-api-test-secret",
                        "--infracture.admin.username=",
                        "--infracture.admin.email=",
                        "--infracture.admin.display-name=",
                        "--infracture.admin.password=")) {
            int restartedPort = Integer.parseInt(restarted.getEnvironment().getProperty("local.server.port"));
            String publicCoverUrl = given().port(restartedPort).get("/api/v1/public/projects/" + projectId)
                    .then().statusCode(200)
                    .body("coverScenarioId", equalTo((int) secondId))
                    .extract().path("coverUrl");
            byte[] afterRestart = given().port(restartedPort).urlEncodingEnabled(false).get(publicCoverUrl)
                    .then().statusCode(200).contentType(containsString("image/svg+xml")).extract().asByteArray();
            assertThat(firstId).isNotEqualTo(secondId);
            assertThat(afterRestart).isEqualTo(beforeRestart);
        }
    }

    private long createProject(ApiSession session, String name) {
        return session.write().body("{\"name\":\"" + name + "\"}")
                .post("/api/v1/projects").then().statusCode(201).extract().jsonPath().getLong("id");
    }

    private long createScenario(ApiSession session, long projectId, String name) {
        return session.write().body("{\"name\":\"" + name + "\"}")
                .post("/api/v1/projects/" + projectId + "/scenarios")
                .then().statusCode(201).extract().jsonPath().getLong("id");
    }

    private void saveGraph(ApiSession session, long projectId, long scenarioId, int expectedRevision, String body) {
        session.write().body(body)
                .put("/api/v1/projects/" + projectId + "/scenarios/" + scenarioId + "/graph")
                .then().statusCode(200)
                .body("revision", equalTo(expectedRevision + 1));
    }

    private static String singleNode(int revision, UUID key, String templateKey, String name, double x, double y) {
        String profile = "http-service".equals(templateKey) ? "STATELESS" : "DEFAULT";
        String params = "http-service".equals(templateKey) ? "{\"responseDelayMs\":0}" : "{}";
        return """
                {
                  "revision": %d,
                  "components": [
                    {
                      "key": "%s",
                      "templateKey": "%s",
                      "name": "%s",
                      "position": {"x": %s, "y": %s},
                      "profile": "%s",
                      "parameters": %s
                    }
                  ],
                  "connections": [],
                  "workload": null
                }
                """.formatted(revision, key, templateKey, name, x, y, profile, params);
    }

    private static String twoNodesWithConnection(UUID apiKey, UUID cacheKey) {
        return """
                {
                  "revision": 1,
                  "components": [
                    {
                      "key": "%s",
                      "templateKey": "http-service",
                      "name": "orders-api",
                      "position": {"x": 100, "y": 100},
                      "profile": "CACHE_ASIDE",
                      "parameters": {"responseDelayMs": 0}
                    },
                    {
                      "key": "%s",
                      "templateKey": "redis",
                      "name": "orders-cache",
                      "position": {"x": 420, "y": 100},
                      "profile": "DEFAULT",
                      "parameters": {}
                    }
                  ],
                  "connections": [
                    {"sourceKey": "%s", "port": "cache", "targetKey": "%s"}
                  ],
                  "workload": {
                    "targetKey": "%s",
                    "profile": "CONSTANT_HTTP",
                    "parameters": {"requestsPerSecond": 10, "virtualUsers": 5, "durationSeconds": 60},
                    "seed": 42
                  }
                }
                """.formatted(apiKey, cacheKey, apiKey, cacheKey, apiKey);
    }
}
