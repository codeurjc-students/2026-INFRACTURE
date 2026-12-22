package es.codeurjc.infracture.project.api;

import static es.codeurjc.infracture.shared.api.ProblemResponses.problem;
import static io.restassured.RestAssured.given;
import static org.hamcrest.Matchers.anyOf;
import static org.hamcrest.Matchers.emptyOrNullString;
import static org.hamcrest.Matchers.equalTo;
import static org.hamcrest.Matchers.hasKey;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.not;

import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.persistence.UserRepository;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.persistence.ProjectRepository;
import es.codeurjc.infracture.project.persistence.ScenarioRepository;
import es.codeurjc.infracture.shared.TestDatabase;
import io.restassured.http.ContentType;
import java.util.List;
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

@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@TestPropertySource("classpath:admin-test.properties")
class PublicScenarioApiSystemTests {

    static final TestDatabase testDatabase = TestDatabase.create();

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        testDatabase.register(registry);
    }

    @LocalServerPort
    private int port;

    @Autowired
    private ScenarioRepository scenarioRepository;

    @Autowired
    private ProjectRepository projectRepository;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @BeforeEach
    void clearProjects() {
        jdbcTemplate.update("UPDATE projects SET cover_scenario_id = NULL, cover_image_key = NULL");
        scenarioRepository.deleteAll();
        projectRepository.deleteAll();
    }

    @Test
    void exposesAllPublicScenariosAndCompleteProjectedGraphWithoutSensitiveFields() {
        ApiSession alice = ApiSession.signUp(port);
        long projectId = createProject(alice, "Cache lab");
        long firstScenarioId = createScenario(alice, projectId, "Cold cache", "Starts empty");
        long secondScenarioId = createScenario(alice, projectId, "Warm cache", "Preloaded cache");

        UUID apiKey = UUID.randomUUID();
        UUID cacheKey = UUID.randomUUID();
        UUID dbKey = UUID.randomUUID();

        alice.write()
                .body("""
                        {
                          "revision": 1,
                          "components": [
                            {
                              "key": "%s",
                              "templateKey": "http-service",
                              "name": "orders-api",
                              "position": {"x": 120.5, "y": 80.0},
                              "profile": "CACHE_ASIDE",
                              "parameters": {
                                "responseDelayMs": 35,
                                "password": 1234,
                                "connectionString": 5678
                              }
                            },
                            {
                              "key": "%s",
                              "templateKey": "redis",
                              "name": "orders-cache",
                              "position": {"x": 420.0, "y": 40.0},
                              "profile": "DEFAULT",
                              "parameters": {"dockerToken": 99}
                            },
                            {
                              "key": "%s",
                              "templateKey": "postgresql",
                              "name": "orders-db",
                              "position": {"x": 420.0, "y": 180.0},
                              "profile": "DEFAULT",
                              "parameters": {}
                            }
                          ],
                          "connections": [
                            {"sourceKey": "%s", "port": "cache", "targetKey": "%s"},
                            {"sourceKey": "%s", "port": "database", "targetKey": "%s"}
                          ],
                          "workload": {
                            "targetKey": "%s",
                            "profile": "REPEATED_READ",
                            "parameters": {
                              "requestsPerSecond": 12,
                              "virtualUsers": 3,
                              "durationSeconds": 90,
                              "datasetSize": 20,
                              "apiSecret": 77
                            },
                            "seed": 42,
                            "position": {"x": -160, "y": 300}
                          }
                        }
                        """.formatted(apiKey, cacheKey, dbKey, apiKey, cacheKey, apiKey, dbKey, apiKey))
                .put("/api/v1/projects/" + projectId + "/scenarios/" + firstScenarioId + "/graph")
                .then().statusCode(200);

        // Private project is completely hidden before publication.
        given().port(port).get("/api/v1/public/projects/" + projectId + "/scenarios")
                .then().spec(problem(404, "Project not found"));
        given().port(port).get("/api/v1/public/projects/" + projectId + "/scenarios/" + firstScenarioId)
                .then().spec(problem(404, "Project not found"));
        given().port(port).get("/api/v1/public/projects/" + projectId + "/scenarios/" + firstScenarioId + "/graph")
                .then().spec(problem(404, "Project not found"));

        publish(alice, projectId);

        given().port(port).get("/api/v1/public/projects/" + projectId + "/scenarios")
                .then().statusCode(200)
                .body("content", hasSize(2))
                .body("content.name", equalTo(List.of("Warm cache", "Cold cache")))
                .body("content[0]", not(hasKey("owner")))
                .body("content[0]", not(hasKey("email")))
                .body("content[0]", not(hasKey("executions")))
                .body("content[0]", not(hasKey("history")));

        given().port(port).get("/api/v1/public/projects/" + projectId + "/scenarios/" + secondScenarioId)
                .then().statusCode(200)
                .body("id", equalTo((int) secondScenarioId))
                .body("name", equalTo("Warm cache"))
                .body("description", equalTo("Preloaded cache"))
                .body("revision", equalTo(1));

        given().port(port).get("/api/v1/public/projects/" + projectId + "/scenarios/" + firstScenarioId + "/graph")
                .then().statusCode(200)
                .body("revision", equalTo(2))
                .body("components", hasSize(3))
                .body("components[0].key", equalTo(apiKey.toString()))
                .body("components[0].templateKey", equalTo("http-service"))
                .body("components[0].type", equalTo("HTTP_SERVICE"))
                .body("components[0].name", equalTo("orders-api"))
                .body("components[0].position.x", equalTo(120.5f))
                .body("components[0].position.y", equalTo(80.0f))
                .body("components[0].profile", equalTo("CACHE_ASIDE"))
                .body("components[0].parameters.responseDelayMs", equalTo(35))
                .body("components[0].parameters", not(hasKey("password")))
                .body("components[0].parameters", not(hasKey("connectionString")))
                .body("components[0]", not(hasKey("id")))
                .body("components[0]", not(hasKey("image")))
                .body("components[0]", not(hasKey("command")))
                .body("components[0]", not(hasKey("environment")))
                .body("components[1].parameters", not(hasKey("dockerToken")))
                .body("connections", hasSize(2))
                .body("connections[0].sourceKey", equalTo(apiKey.toString()))
                .body("connections[0].port", equalTo("cache"))
                .body("connections[0].targetKey", equalTo(cacheKey.toString()))
                .body("workload.targetKey", equalTo(apiKey.toString()))
                .body("workload.profile", equalTo("REPEATED_READ"))
                .body("workload.parameters.requestsPerSecond", equalTo(12))
                .body("workload.parameters.datasetSize", equalTo(20))
                .body("workload.parameters", not(hasKey("apiSecret")))
                .body("workload.seed", equalTo(42))
                .body("workload.position.x", equalTo(-160.0f))
                .body("workload.position.y", equalTo(300.0f))
                .body("$", not(hasKey("executions")))
                .body("$", not(hasKey("history")))
                .body("$", not(hasKey("email")));
    }

    @Test
    void pagesPublicScenariosAndHidesAfterWithdrawalOrAccountDeactivation() {
        ApiSession alice = ApiSession.signUp(port);
        long projectId = createProject(alice, "Paged lab");
        long otherProjectId = createProject(alice, "Other lab");
        publish(alice, projectId);
        publish(alice, otherProjectId);

        long lastScenarioId = 0;
        for (int index = 1; index <= 11; index++) {
            lastScenarioId = createScenario(alice, projectId, "Scenario " + String.format("%02d", index), null);
        }
        long foreignScenarioId = createScenario(alice, otherProjectId, "Foreign scenario", null);

        given().port(port).get("/api/v1/public/projects/" + projectId + "/scenarios")
                .then().statusCode(200)
                .body("content", hasSize(10))
                .body("content[0].name", equalTo("Scenario 11"))
                .body("page.totalElements", equalTo(11))
                .body("page.totalPages", equalTo(2));

        given().port(port).queryParam("page", 1).get("/api/v1/public/projects/" + projectId + "/scenarios")
                .then().statusCode(200)
                .body("content", hasSize(1))
                .body("content[0].name", equalTo("Scenario 01"));

        // Scenario belonging to another public project is rejected under this projectId.
        given().port(port).get("/api/v1/public/projects/" + projectId + "/scenarios/" + foreignScenarioId)
                .then().spec(problem(404, "Scenario not found"));
        given().port(port).get("/api/v1/public/projects/" + projectId + "/scenarios/" + foreignScenarioId + "/graph")
                .then().spec(problem(404, "Scenario not found"));

        // Invalid pagination and malformed IDs return 400 ProblemDetail.
        given().port(port).queryParam("size", 101).get("/api/v1/public/projects/" + projectId + "/scenarios")
                .then().spec(problem(400, not(emptyOrNullString())));
        given().port(port).get("/api/v1/public/projects/" + projectId + "/scenarios/not-a-number/graph")
                .then().spec(problem(400, not(emptyOrNullString())));

        // Deactivating the owner hides all public scenario endpoints immediately.
        Project saved = projectRepository.findById(projectId).orElseThrow();
        User owner = userRepository.findById(saved.getOwner().getId()).orElseThrow();
        owner.setActive(false);
        userRepository.saveAndFlush(owner);

        given().port(port).get("/api/v1/public/projects/" + projectId + "/scenarios")
                .then().spec(problem(404, "Project not found"));
        given().port(port).get("/api/v1/public/projects/" + projectId + "/scenarios/" + lastScenarioId + "/graph")
                .then().spec(problem(404, "Project not found"));

        owner.setActive(true);
        userRepository.saveAndFlush(owner);

        given().port(port).get("/api/v1/public/projects/" + projectId + "/scenarios/" + lastScenarioId + "/graph")
                .then().statusCode(200);

        // Withdrawing the project back to PRIVATE hides all public scenario endpoints immediately.
        alice.write().body("{\"visibility\":\"PRIVATE\"}")
                .put("/api/v1/projects/" + projectId + "/visibility")
                .then().statusCode(200);

        given().port(port).get("/api/v1/public/projects/" + projectId + "/scenarios")
                .then().spec(problem(404, "Project not found"));
        given().port(port).get("/api/v1/public/projects/" + projectId + "/scenarios/" + lastScenarioId)
                .then().spec(problem(404, "Project not found"));
        given().port(port).get("/api/v1/public/projects/" + projectId + "/scenarios/" + lastScenarioId + "/graph")
                .then().spec(problem(404, "Project not found"));
    }

    @Test
    void rejectsMutationsRunStopObservationAndHistoryOnPublicProjectsForVisitorsAndOtherUsers() {
        ApiSession alice = ApiSession.signUp(port);
        ApiSession bob = ApiSession.signUp(port);
        long projectId = createProject(alice, "Shared lab");
        long scenarioId = createScenario(alice, projectId, "Read-only scenario", null);
        publish(alice, projectId);

        // Direct writes to public scenario endpoints are denied for both visitors and authenticated users.
        given().port(port).contentType(ContentType.JSON).body("{\"name\":\"Injected\"}")
                .post("/api/v1/public/projects/" + projectId + "/scenarios")
                .then().statusCode(anyOf(equalTo(401), equalTo(403)));
        given().port(port).contentType(ContentType.JSON)
                .body("{\"revision\":1,\"components\":[],\"connections\":[],\"workload\":null}")
                .put("/api/v1/public/projects/" + projectId + "/scenarios/" + scenarioId + "/graph")
                .then().statusCode(anyOf(equalTo(401), equalTo(403)));

        bob.write().body("{\"name\":\"Injected\"}")
                .post("/api/v1/public/projects/" + projectId + "/scenarios")
                .then().statusCode(405);
        bob.write().body("{\"revision\":1,\"components\":[],\"connections\":[],\"workload\":null}")
                .put("/api/v1/public/projects/" + projectId + "/scenarios/" + scenarioId + "/graph")
                .then().statusCode(405);

        // Visitors cannot access private scenario, save, Run, Stop, current execution, events or metrics.
        given().port(port).get("/api/v1/projects/" + projectId + "/scenarios/" + scenarioId + "/graph")
                .then().statusCode(401);
        given().port(port).contentType(ContentType.JSON).body("{\"revision\":1}")
                .post("/api/v1/projects/" + projectId + "/scenarios/" + scenarioId + "/executions")
                .then().statusCode(anyOf(equalTo(401), equalTo(403)));
        given().port(port).get("/api/v1/projects/" + projectId + "/scenarios/" + scenarioId + "/executions/current")
                .then().statusCode(401);
        given().port(port).get("/api/v1/projects/" + projectId + "/scenarios/" + scenarioId + "/executions/1/events")
                .then().statusCode(401);
        given().port(port).get("/api/v1/projects/" + projectId + "/scenarios/" + scenarioId + "/executions/1/metrics")
                .then().statusCode(401);

        // Other signed-in users cannot edit, Run, Stop or observe executions on a public project either.
        bob.write().body("{\"name\":\"Hijacked\"}")
                .put("/api/v1/projects/" + projectId + "/scenarios/" + scenarioId)
                .then().spec(problem(404, "Project not found"));
        bob.write().body("{\"revision\":1,\"components\":[],\"connections\":[],\"workload\":null}")
                .put("/api/v1/projects/" + projectId + "/scenarios/" + scenarioId + "/graph")
                .then().spec(problem(404, "Project not found"));
        bob.write().body("{\"revision\":1}")
                .post("/api/v1/projects/" + projectId + "/scenarios/" + scenarioId + "/executions")
                .then().spec(problem(404, "Project not found"));
        bob.write().post("/api/v1/projects/" + projectId + "/scenarios/" + scenarioId + "/executions/1/stop")
                .then().spec(problem(404, "Project not found"));
        bob.read().get("/api/v1/projects/" + projectId + "/scenarios/" + scenarioId + "/executions/current")
                .then().spec(problem(404, "Project not found"));
        bob.read().get("/api/v1/projects/" + projectId + "/scenarios/" + scenarioId + "/executions/1/metrics")
                .then().spec(problem(404, "Project not found"));
    }

    private long createProject(ApiSession session, String name) {
        return session.write().body("{\"name\":\"" + name + "\"}")
                .post("/api/v1/projects")
                .then().statusCode(201).extract().jsonPath().getLong("id");
    }

    private long createScenario(ApiSession session, long projectId, String name, String description) {
        String body = description == null
                ? "{\"name\":\"" + name + "\"}"
                : "{\"name\":\"" + name + "\",\"description\":\"" + description + "\"}";
        return session.write().body(body)
                .post("/api/v1/projects/" + projectId + "/scenarios")
                .then().statusCode(201).extract().jsonPath().getLong("id");
    }

    private void publish(ApiSession session, long projectId) {
        session.write().body("{\"visibility\":\"PUBLIC\"}")
                .put("/api/v1/projects/" + projectId + "/visibility")
                .then().statusCode(200);
    }
}
