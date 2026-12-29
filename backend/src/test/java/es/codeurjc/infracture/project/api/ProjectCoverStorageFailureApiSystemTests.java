package es.codeurjc.infracture.project.api;

import static es.codeurjc.infracture.shared.api.ProblemResponses.problem;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.equalTo;
import static org.hamcrest.Matchers.nullValue;

import es.codeurjc.infracture.project.persistence.ProjectRepository;
import es.codeurjc.infracture.shared.TestDatabase;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

// Stops the storage server mid-test, so it owns its own containers.
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@TestPropertySource("classpath:admin-test.properties")
@Testcontainers
class ProjectCoverStorageFailureApiSystemTests {

    static final TestDatabase testDatabase = TestDatabase.create();

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        testDatabase.register(registry);
    }

    @Container
    static final GenericContainer<?> rustfs = new GenericContainer<>("rustfs/rustfs:1.0.7")
            .withEnv("RUSTFS_ACCESS_KEY", "cover-failure-test")
            .withEnv("RUSTFS_SECRET_KEY", "cover-failure-test-secret")
            .withExposedPorts(9000)
            .waitingFor(Wait.forHttp("/health").forPort(9000));

    @DynamicPropertySource
    static void storage(DynamicPropertyRegistry registry) {
        registry.add("infracture.storage.endpoint",
                () -> "http://%s:%d".formatted(rustfs.getHost(), rustfs.getMappedPort(9000)));
        registry.add("infracture.storage.access-key", () -> "cover-failure-test");
        registry.add("infracture.storage.secret-key", () -> "cover-failure-test-secret");
    }

    @LocalServerPort
    private int port;

    @Autowired
    private ProjectRepository projectRepository;

    @Test
    void storageOutageKeepsGraphSaveAndPreviousCoverAndFallsBackToLogoOnScenarioSwitch() {
        ApiSession alice = ApiSession.signUp(port);
        long projectId = alice.write().body("{\"name\":\"Outage lab\"}")
                .post("/api/v1/projects").then().statusCode(201).extract().jsonPath().getLong("id");
        long firstId = alice.write().body("{\"name\":\"First\"}")
                .post("/api/v1/projects/" + projectId + "/scenarios")
                .then().statusCode(201).extract().jsonPath().getLong("id");
        long secondId = alice.write().body("{\"name\":\"Second\"}")
                .post("/api/v1/projects/" + projectId + "/scenarios")
                .then().statusCode(201).extract().jsonPath().getLong("id");

        alice.write().body(singleNode(1, UUID.randomUUID(), "api-v1"))
                .put("/api/v1/projects/" + projectId + "/scenarios/" + firstId + "/graph")
                .then().statusCode(200);
        alice.write().body(singleNode(1, UUID.randomUUID(), "second-api"))
                .put("/api/v1/projects/" + projectId + "/scenarios/" + secondId + "/graph")
                .then().statusCode(200);

        String previousCoverUrl = alice.read().get("/api/v1/projects/" + projectId)
                .then().statusCode(200).extract().path("coverUrl");
        String previousKey = projectRepository.findById(projectId).orElseThrow().getCoverImageKey();
        assertThat(previousCoverUrl).isNotNull();
        assertThat(previousKey).isNotNull();

        rustfs.stop();

        // Reading a stored cover while storage is unavailable returns 503 ProblemDetail (never a 500 stack trace).
        alice.read().urlEncodingEnabled(false).get(previousCoverUrl)
                .then().spec(problem(503, "Image storage is unavailable. Try again later."));

        // Saving the selected scenario still succeeds and keeps the previous valid cover reference.
        alice.write().body(singleNode(2, UUID.randomUUID(), "api-v2"))
                .put("/api/v1/projects/" + projectId + "/scenarios/" + firstId + "/graph")
                .then().statusCode(200)
                .body("revision", equalTo(3));

        alice.read().get("/api/v1/projects/" + projectId)
                .then().statusCode(200)
                .body("coverScenarioId", equalTo((int) firstId))
                .body("coverUrl", equalTo(previousCoverUrl));
        assertThat(projectRepository.findById(projectId).orElseThrow().getCoverImageKey()).isEqualTo(previousKey);

        // Switching to another scenario during outage persists selection and falls back to the logo (null coverUrl).
        alice.write().body("{\"scenarioId\":" + secondId + "}")
                .put("/api/v1/projects/" + projectId + "/cover-scenario")
                .then().statusCode(200)
                .body("coverScenarioId", equalTo((int) secondId))
                .body("coverUrl", nullValue());
        assertThat(projectRepository.findById(projectId).orElseThrow().getCoverImageKey()).isNull();

        // Cloning into a new private project during a storage outage still commits the copy without a cover image.
        var cloned = alice.write()
                .body("{\"newProjectName\":\"Outage clone\",\"name\":\"Cloned first\"}")
                .post("/api/v1/projects/" + projectId + "/scenarios/" + firstId + "/clone")
                .then().statusCode(201).extract().jsonPath();
        long clonedProjectId = cloned.getLong("projectId");
        long clonedScenarioId = cloned.getLong("scenario.id");

        alice.read().get("/api/v1/projects/" + clonedProjectId)
                .then().statusCode(200)
                .body("coverScenarioId", equalTo((int) clonedScenarioId))
                .body("coverUrl", nullValue());
        assertThat(projectRepository.findById(clonedProjectId).orElseThrow().getCoverImageKey()).isNull();
    }

    private static String singleNode(int revision, UUID key, String name) {
        return """
                {
                  "revision": %d,
                  "components": [
                    {
                      "key": "%s",
                      "templateKey": "http-service",
                      "name": "%s",
                      "position": {"x": 120, "y": 100},
                      "profile": "STATELESS",
                      "parameters": {"responseDelayMs": 0}
                    }
                  ],
                  "connections": [],
                  "workload": null
                }
                """.formatted(revision, key, name);
    }
}
