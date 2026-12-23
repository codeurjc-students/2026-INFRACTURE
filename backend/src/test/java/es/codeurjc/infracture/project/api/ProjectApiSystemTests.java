package es.codeurjc.infracture.project.api;

import static es.codeurjc.infracture.shared.api.ProblemResponses.problem;
import static io.restassured.RestAssured.given;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.anyOf;
import static org.hamcrest.Matchers.emptyOrNullString;
import static org.hamcrest.Matchers.equalTo;
import static org.hamcrest.Matchers.hasKey;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.not;
import static org.hamcrest.Matchers.notNullValue;
import static org.hamcrest.Matchers.nullValue;

import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.persistence.UserRepository;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.persistence.ProjectRepository;
import es.codeurjc.infracture.project.persistence.ScenarioRepository;
import es.codeurjc.infracture.shared.TestDatabase;
import io.restassured.http.ContentType;
import io.restassured.response.Response;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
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
class ProjectApiSystemTests {

    static final TestDatabase testDatabase = TestDatabase.create();

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        testDatabase.register(registry);
    }

    @LocalServerPort
    private int port;

    @Autowired
    private ProjectRepository repository;

    @Autowired
    private ScenarioRepository scenarioRepository;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @BeforeEach
    void clearProjects() {
        jdbcTemplate.update("UPDATE projects SET cover_scenario_id = NULL, cover_image_key = NULL");
        scenarioRepository.deleteAllInBatch();
        repository.deleteAllInBatch();
    }

    @Test
    void createsReadsAndEditsOwnPrivateProject() {
        ApiSession alice = signUp();

        Response created = alice.write().body("""
                {"name":"  Cache lab  ","description":"Redis in front of PostgreSQL"}
                """).post("/api/v1/projects");
        created.then().statusCode(201)
                .body("name", equalTo("Cache lab"))
                .body("description", equalTo("Redis in front of PostgreSQL"));
        String location = created.header("Location");
        long id = created.jsonPath().getLong("id");
        assertThat(location).endsWith("/api/v1/projects/" + id);

        alice.read().get(location).then().statusCode(200).body("name", equalTo("Cache lab"));

        alice.write().body("""
                {"name":"Renamed lab","description":""}
                """).put("/api/v1/projects/" + id)
                .then().statusCode(200).body("name", equalTo("Renamed lab")).body("description", nullValue());
        alice.read().get("/api/v1/projects/" + id).then().statusCode(200)
                .body("name", equalTo("Renamed lab")).body("description", nullValue());
    }

    @Test
    void pagesOnlyOwnProjectsNewestFirst() {
        ApiSession alice = signUp();
        ApiSession bob = signUp();
        for (int number = 1; number <= 11; number++) {
            alice.write().body("{\"name\":\"Alice lab " + number + "\"}").post("/api/v1/projects")
                    .then().statusCode(201);
        }
        bob.write().body("{\"name\":\"Bob lab\"}").post("/api/v1/projects").then().statusCode(201);

        alice.read().get("/api/v1/projects").then().statusCode(200)
                .body("content", hasSize(10))
                .body("content[0].name", equalTo("Alice lab 11"))
                .body("page.totalElements", equalTo(11))
                .body("page.totalPages", equalTo(2));
        alice.read().queryParam("page", 1).get("/api/v1/projects").then().statusCode(200)
                .body("content.name", equalTo(java.util.List.of("Alice lab 1")));
        bob.read().get("/api/v1/projects").then().statusCode(200)
                .body("content.name", equalTo(java.util.List.of("Bob lab")));
        alice.read().queryParam("size", 101).get("/api/v1/projects").then().statusCode(400);
    }

    @Test
    void hidesProjectsFromOtherAccountsAndVisitors() {
        ApiSession alice = signUp();
        ApiSession bob = signUp();
        long id = alice.write().body("{\"name\":\"Private lab\"}").post("/api/v1/projects")
                .then().statusCode(201).extract().jsonPath().getLong("id");

        bob.read().get("/api/v1/projects/" + id).then().statusCode(404);
        bob.write().body("{\"name\":\"Taken over\"}").put("/api/v1/projects/" + id).then().statusCode(404);
        given().port(port).get("/api/v1/projects/" + id).then().statusCode(401);
        given().port(port).get("/api/v1/projects").then().statusCode(401);

        assertThat(repository.findById(id)).get().extracting(project -> project.getName()).isEqualTo("Private lab");
    }

    @ParameterizedTest
    @ValueSource(strings = { "id", "ownerId", "owner", "createdAt", "visibility" })
    void rejectsFieldsControlledByTheServerWithoutCreatingProject(String field) {
        ApiSession alice = signUp();

        alice.write().body("{\"name\":\"Tampered\",\"" + field + "\":1}").post("/api/v1/projects")
                .then().statusCode(400);
        assertThat(repository.count()).isZero();
    }

    @Test
    void rejectsInvalidProjectDetails() {
        ApiSession alice = signUp();

        alice.write().body("{\"name\":\"   \"}").post("/api/v1/projects")
                .then().statusCode(400)
                .body("detail", org.hamcrest.Matchers.containsString("Project name is required"));
        alice.write().body("{\"name\":\"" + "n".repeat(31) + "\"}").post("/api/v1/projects")
                .then().statusCode(400);
        long id = alice.write().body("{\"name\":\"Valid lab\"}").post("/api/v1/projects")
                .then().statusCode(201).extract().jsonPath().getLong("id");
        alice.write().body("{\"name\":\"Valid lab\",\"description\":\"" + "d".repeat(281) + "\"}")
                .put("/api/v1/projects/" + id).then().statusCode(400);
        alice.read().get("/api/v1/projects/" + id).then().body("description", nullValue());
    }

    @Test
    void returnsServiceValidationAsProblemDetail() {
        ApiSession alice = signUp();

        alice.write().body("{\"name\":\"   \"}").post("/api/v1/projects")
                .then().spec(problem(400, "Project name is required"));
    }

    @Test
    void returnsMalformedRequestsAsProblemDetail() {
        ApiSession alice = signUp();

        alice.read().queryParam("size", 101).get("/api/v1/projects")
                .then().spec(problem(400, not(emptyOrNullString())));
        alice.read().get("/api/v1/projects/not-a-number")
                .then().spec(problem(400, not(emptyOrNullString())));
        alice.write().body("{\"name\":").post("/api/v1/projects")
                .then().spec(problem(400, not(emptyOrNullString())));
        alice.write().body("{\"name\":\"Tampered\",\"ownerId\":1}").post("/api/v1/projects")
                .then().spec(problem(400, not(emptyOrNullString())));
    }

    @Test
    void returnsMissingOrOtherUsersProjectAsProblemDetail() {
        ApiSession alice = signUp();
        ApiSession bob = signUp();
        long id = alice.write().body("{\"name\":\"Private lab\"}").post("/api/v1/projects")
                .then().statusCode(201).extract().jsonPath().getLong("id");

        bob.read().get("/api/v1/projects/" + id).then().spec(problem(404, "Project not found"));
        alice.read().get("/api/v1/projects/" + (id + 1000)).then().spec(problem(404, "Project not found"));
    }

    @Test
    void returnsUnknownApiRouteAsProblemDetail() {
        ApiSession alice = signUp();

        alice.read().get("/api/v1/unknown-resource")
                .then().spec(problem(404, "The requested resource does not exist."));
    }

    @Test
    void returnsMethodNotAllowedAsProblemDetail() {
        ApiSession alice = signUp();

        alice.write().delete("/api/v1/projects").then().spec(problem(405, not(emptyOrNullString())));
    }

    @Test
    void publishesDiscoversWithAllowedProjectionAndWithdrawsProject() {
        ApiSession alice = signUp();
        long id = alice.write().body("""
                {"name":"Cache lab","description":"Redis in front of PostgreSQL"}
                """).post("/api/v1/projects")
                .then().statusCode(201)
                .body("visibility", equalTo("PRIVATE"))
                .body("publishedAt", nullValue())
                .extract().jsonPath().getLong("id");
        drawCover(alice, id, 5, "redis");
        // Stays listed throughout, so an empty list never passes for a hidden project.
        publish(alice, "Control lab", 5, "redis");

        given().port(port).get("/api/v1/public/projects/" + id).then().spec(problem(404, "Project not found"));
        given().port(port).get("/api/v1/public/projects").then().statusCode(200)
                .body("content.name", equalTo(List.of("Control lab")));

        alice.write().body("{\"visibility\":\"PUBLIC\"}")
                .put("/api/v1/projects/" + id + "/visibility")
                .then().statusCode(200)
                .body("visibility", equalTo("PUBLIC"))
                .body("publishedAt", notNullValue());

        given().port(port).get("/api/v1/public/projects")
                .then().statusCode(200)
                .body("content", hasSize(2))
                .body("content[0].id", equalTo((int) id))
                .body("content[0].name", equalTo("Cache lab"))
                .body("content[0].description", equalTo("Redis in front of PostgreSQL"))
                .body("content[0].author.displayName", equalTo("Project User"))
                .body("content[0].author.username", not(emptyOrNullString()))
                .body("content[0].author", not(hasKey("email")))
                .body("content[0].author", not(hasKey("role")))
                .body("content[0].author", not(hasKey("active")))
                .body("content[0].author", not(hasKey("avatarKey")))
                .body("content[0]", not(hasKey("scenarios")))
                .body("content[0]", not(hasKey("executions")))
                .body("content[0]", not(hasKey("history")));

        given().port(port).get("/api/v1/public/projects/" + id)
                .then().statusCode(200)
                .body("name", equalTo("Cache lab"))
                .body("author.displayName", equalTo("Project User"))
                .body("author", not(hasKey("email")))
                .body("author", not(hasKey("role")))
                .body("author", not(hasKey("active")))
                .body("author", not(hasKey("avatarKey")));

        alice.write().body("{\"visibility\":\"PRIVATE\"}")
                .put("/api/v1/projects/" + id + "/visibility")
                .then().statusCode(200)
                .body("visibility", equalTo("PRIVATE"))
                .body("publishedAt", nullValue());

        given().port(port).get("/api/v1/public/projects/" + id).then().spec(problem(404, "Project not found"));
        given().port(port).get("/api/v1/public/projects").then().statusCode(200)
                .body("content.name", equalTo(List.of("Control lab")));
    }

    @Test
    void pagesFiltersAndOrdersPublicProjectsAndRejectsInvalidParams() {
        ApiSession alice = signUp();
        for (int number = 1; number <= 11; number++) {
            publish(alice, "Lab " + String.format("%02d", number), number, "redis");
        }
        alice.write().body("{\"name\":\"Hidden\",\"description\":\"Secret 100%_match\"}")
                .post("/api/v1/projects").then().statusCode(201);
        publish(alice, "Alpha", null, "http-service", "http-service", "redis");
        long emptyId = create(alice, "Nothing here");
        makePublic(alice, emptyId);

        given().port(port).get("/api/v1/public/projects")
                .then().statusCode(200)
                .body("content", hasSize(10))
                .body("content[0].name", equalTo("Alpha"))
                .body("page.totalElements", equalTo(12))
                .body("page.totalPages", equalTo(2));

        given().port(port).queryParam("page", 1).get("/api/v1/public/projects")
                .then().statusCode(200)
                .body("content", hasSize(2));

        given().port(port).queryParam("sort", "name").get("/api/v1/public/projects")
                .then().statusCode(200)
                .body("content[0].name", equalTo("Alpha"))
                .body("content[1].name", equalTo("Lab 01"));

        given().port(port).queryParam("q", "Lab_01").get("/api/v1/public/projects")
                .then().statusCode(200).body("content", hasSize(0));
        String username = given().port(port).get("/api/v1/public/projects")
                .then().extract().jsonPath().getString("content[0].author.username");
        given().port(port).queryParam("author", " " + username.toUpperCase(Locale.ROOT) + " ")
                .get("/api/v1/public/projects")
                .then().statusCode(200).body("page.totalElements", equalTo(13));
        given().port(port).queryParam("q", "100%_match").get("/api/v1/public/projects")
                .then().statusCode(200).body("content", hasSize(0));
        given().port(port).queryParam("q", "Nothing").get("/api/v1/public/projects")
                .then().statusCode(200)
                .body("content.name", equalTo(List.of("Nothing here")));
        given().port(port).get("/api/v1/public/projects/" + emptyId).then().statusCode(200);

        given().port(port).queryParam("blocks", "HTTP_SERVICE", "HTTP_SERVICE").get("/api/v1/public/projects")
                .then().statusCode(200)
                .body("content.name", equalTo(List.of("Alpha")));

        long alphaId = given().port(port).queryParam("q", "Alpha").get("/api/v1/public/projects")
                .then().statusCode(200)
                .body("content[0].shownScenario.id", equalTo(coverOf("Alpha")))
                .body("content[0].shownScenario.name", equalTo("Baseline"))
                .extract().jsonPath().getLong("content[0].id");
        long queueId = draw(alice, alphaId, "Queue of orders", null, "rabbitmq");
        given().port(port).queryParam("blocks", "RABBITMQ").get("/api/v1/public/projects")
                .then().statusCode(200)
                .body("content.name", equalTo(List.of("Alpha")))
                .body("content[0].shownScenario.id", equalTo((int) queueId))
                .body("content[0].coverScenarioId", equalTo(coverOf("Alpha")));
        given().port(port).queryParam("q", "of ORDERS").get("/api/v1/public/projects")
                .then().statusCode(200)
                .body("content.name", equalTo(List.of("Alpha")))
                .body("content[0].shownScenario.name", equalTo("Queue of orders"));
        given().port(port).queryParam("q", "Nothing").get("/api/v1/public/projects")
                .then().statusCode(200)
                .body("content[0]", hasKey("shownScenario"))
                .body("content[0].shownScenario", nullValue());

        given().port(port).queryParam("sort", "load").queryParam("size", 12).get("/api/v1/public/projects")
                .then().statusCode(200)
                .body("content[0].name", equalTo("Lab 11"))
                .body("content[2].name", equalTo("Lab 09"))
                .body("content[11].name", equalTo("Alpha"));

        given().port(port).queryParam("blocks", "MAINFRAME").get("/api/v1/public/projects")
                .then().spec(problem(400, not(emptyOrNullString())));
        given().port(port).queryParam("blocks", "REDIS", "").get("/api/v1/public/projects")
                .then().spec(problem(400, not(emptyOrNullString())));
        given().port(port).queryParam("blocks", "REDIS", "REDIS", "REDIS", "REDIS", "REDIS")
                .get("/api/v1/public/projects")
                .then().spec(problem(400, not(emptyOrNullString())));

        given().port(port).queryParam("size", 101).get("/api/v1/public/projects")
                .then().spec(problem(400, not(emptyOrNullString())));
        given().port(port).queryParam("sort", "oldest").get("/api/v1/public/projects")
                .then().spec(problem(400, not(emptyOrNullString())));
        given().port(port).get("/api/v1/public/projects/not-a-number")
                .then().spec(problem(400, not(emptyOrNullString())));
    }

    @Test
    void hidesPublicProjectsOfDeactivatedAccountsAndRestoresOnReactivation() {
        ApiSession alice = signUp();
        long id = publish(alice, "Active lab", 5, "redis");
        publish(signUp(), "Control lab", 5, "redis");

        Project saved = repository.findById(id).orElseThrow();
        User owner = userRepository.findById(saved.getOwner().getId()).orElseThrow();
        owner.setActive(false);
        userRepository.saveAndFlush(owner);

        given().port(port).get("/api/v1/public/projects").then().statusCode(200)
                .body("content.name", equalTo(List.of("Control lab")));
        given().port(port).get("/api/v1/public/projects/" + id).then().spec(problem(404, "Project not found"));

        owner.setActive(true);
        userRepository.saveAndFlush(owner);

        given().port(port).get("/api/v1/public/projects").then().statusCode(200)
                .body("content.name", equalTo(List.of("Control lab", "Active lab")));
        given().port(port).get("/api/v1/public/projects/" + id).then().statusCode(200)
                .body("name", equalTo("Active lab"));
    }

    @Test
    void rejectsVisibilityChangesByOthersAdminsAndInvalidPayloadsAndPublicWrites() {
        ApiSession alice = signUp();
        ApiSession bob = signUp();
        ApiSession admin = ApiSession.login(port, "admin@example.com", "A secure initial admin 2026!");
        long id = alice.write().body("{\"name\":\"Owned lab\"}")
                .post("/api/v1/projects").then().statusCode(201).extract().jsonPath().getLong("id");

        bob.write().body("{\"visibility\":\"PUBLIC\"}")
                .put("/api/v1/projects/" + id + "/visibility")
                .then().spec(problem(404, "Project not found"));
        admin.write().body("{\"visibility\":\"PUBLIC\"}")
                .put("/api/v1/projects/" + id + "/visibility")
                .then().spec(problem(404, "Project not found"));

        given().port(port).contentType(ContentType.JSON).body("{\"visibility\":\"PUBLIC\"}")
                .put("/api/v1/projects/" + id + "/visibility")
                .then().statusCode(anyOf(equalTo(401), equalTo(403)));

        alice.write().body("{\"visibility\":\"SECRET\"}")
                .put("/api/v1/projects/" + id + "/visibility")
                .then().spec(problem(400, not(emptyOrNullString())));
        alice.write().body("{}")
                .put("/api/v1/projects/" + id + "/visibility")
                .then().spec(problem(400, "Project visibility is required"));
        alice.write().body("{\"visibility\":null}")
                .put("/api/v1/projects/" + id + "/visibility")
                .then().spec(problem(400, "Project visibility is required"));
        alice.write().body("{\"visibility\":\"PUBLIC\",\"extra\":1}")
                .put("/api/v1/projects/" + id + "/visibility")
                .then().spec(problem(400, not(emptyOrNullString())));

        bob.write().body("{\"name\":\"Injected\"}")
                .post("/api/v1/public/projects")
                .then().statusCode(405);
        given().port(port).contentType(ContentType.JSON).body("{\"name\":\"Injected\"}")
                .post("/api/v1/public/projects")
                .then().statusCode(anyOf(equalTo(401), equalTo(403)));
    }

    @Test
    void rejectsOtherUsersScenarioAndExecutionActionsEvenWhenProjectIsPublic() {
        ApiSession alice = signUp();
        ApiSession bob = signUp();
        long projectId = alice.write().body("{\"name\":\"Shared lab\"}")
                .post("/api/v1/projects").then().statusCode(201).extract().jsonPath().getLong("id");
        long scenarioId = alice.write().body("{\"name\":\"Main scenario\"}")
                .post("/api/v1/projects/" + projectId + "/scenarios")
                .then().statusCode(201).extract().jsonPath().getLong("id");
        alice.write().body("{\"visibility\":\"PUBLIC\"}")
                .put("/api/v1/projects/" + projectId + "/visibility").then().statusCode(200);

        bob.write().body("{\"name\":\"Foreign scenario\"}")
                .post("/api/v1/projects/" + projectId + "/scenarios")
                .then().spec(problem(404, "Project not found"));
        bob.write().body("{\"revision\":1,\"components\":[],\"connections\":[],\"workload\":null}")
                .put("/api/v1/projects/" + projectId + "/scenarios/" + scenarioId + "/graph")
                .then().spec(problem(404, "Project not found"));
        bob.write().body("{\"revision\":1}")
                .post("/api/v1/projects/" + projectId + "/scenarios/" + scenarioId + "/executions")
                .then().spec(problem(404, "Project not found"));
        bob.write()
                .post("/api/v1/projects/" + projectId + "/scenarios/" + scenarioId + "/executions/1/stop")
                .then().spec(problem(404, "Project not found"));
    }

    private ApiSession signUp() {
        return ApiSession.signUp(port);
    }

    private long publish(ApiSession owner, String name, Integer requestsPerSecond, String... templates) {
        long id = create(owner, name);
        drawCover(owner, id, requestsPerSecond, templates);
        makePublic(owner, id);
        return id;
    }

    private long create(ApiSession owner, String name) {
        return owner.write().body(Map.of("name", name)).post("/api/v1/projects")
                .then().statusCode(201).extract().jsonPath().getLong("id");
    }

    private void makePublic(ApiSession owner, long projectId) {
        owner.write().body(Map.of("visibility", "PUBLIC")).put("/api/v1/projects/" + projectId + "/visibility")
                .then().statusCode(200);
    }

    private int coverOf(String name) {
        return given().port(port).queryParam("q", name).get("/api/v1/public/projects")
                .then().statusCode(200).extract().jsonPath().getInt("content[0].coverScenarioId");
    }

    private void drawCover(ApiSession owner, long projectId, Integer requestsPerSecond, String... templates) {
        draw(owner, projectId, "Baseline", requestsPerSecond, templates);
    }

    private long draw(ApiSession owner, long projectId, String name, Integer requestsPerSecond, String... templates) {
        String scenarios = "/api/v1/projects/" + projectId + "/scenarios";
        long scenarioId = owner.write().body(Map.of("name", name)).post(scenarios)
                .then().statusCode(201).extract().jsonPath().getLong("id");
        List<Map<String, Object>> components = Arrays.stream(templates)
                .map(template -> Map.<String, Object>of("key", UUID.randomUUID().toString(), "templateKey", template,
                        "name", template, "position", Map.of("x", 0, "y", 0), "profile",
                        template.equals("http-service") ? "STATELESS" : "DEFAULT", "parameters", Map.of()))
                .toList();
        Map<String, Object> graph = new HashMap<>(
                Map.of("revision", 1, "components", components, "connections", List.of()));
        if (requestsPerSecond != null) {
            graph.put("workload", Map.of("targetKey", components.getFirst().get("key"), "profile", "CONSTANT_HTTP",
                    "parameters", Map.of("requestsPerSecond", requestsPerSecond), "seed", 1));
        }
        owner.write().body(graph).put(scenarios + "/" + scenarioId + "/graph").then().statusCode(200);
        return scenarioId;
    }
}
