package es.codeurjc.infracture.project.api;

import static es.codeurjc.infracture.shared.api.ProblemResponses.problem;
import static io.restassured.RestAssured.given;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.equalTo;
import static org.hamcrest.Matchers.hasSize;

import es.codeurjc.infracture.project.persistence.ProjectRepository;
import es.codeurjc.infracture.project.persistence.ScenarioRepository;
import es.codeurjc.infracture.shared.TestDatabase;
import io.restassured.specification.RequestSpecification;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.stream.IntStream;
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
class ScenarioGraphApiSystemTests {

    private static final String ORDERS = "3f0c8a1e-5b7d-4c2a-9f1e-2d6b8a4c7e10";
    private static final String USERS = "7a1d2c3b-4e5f-4a6b-8c9d-0e1f2a3b4c5d";
    private static final String CACHE = "0b9c8d7e-6f5a-4b3c-8d2e-1f0a9b8c7d6e";
    private static final String BROKER = "5c4b3a29-1807-4f6e-9d5c-4b3a29180700";

    static final TestDatabase testDatabase = TestDatabase.create();

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        testDatabase.register(registry);
    }

    @LocalServerPort
    private int port;

    @Autowired
    private ScenarioRepository scenarios;

    @Autowired
    private ProjectRepository projects;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @BeforeEach
    void clearProjects() {
        jdbcTemplate.update("UPDATE projects SET cover_scenario_id = NULL, cover_image_key = NULL");
        scenarios.deleteAllInBatch();
        projects.deleteAllInBatch();
    }

    @Test
    void savesAndReopensTheGraphIncrementingTheRevision() {
        ApiSession alice = ApiSession.signUp(port);
        String scenario = createScenario(alice);

        alice.read().get(scenario + "/graph").then().statusCode(200)
                .body("revision", equalTo(1)).body("components", hasSize(0));

        alice.write().body(graph(1,
                http(ORDERS, "  orders-api  ", 120.5, -40, 0),
                http(USERS, "users-api", 400, 80, 250),
                redis(CACHE)))
                .put(scenario + "/graph").then().statusCode(200)
                .body("revision", equalTo(2))
                .body("components", hasSize(3))
                .body("issues.code", equalTo(List.of("NO_WORKLOAD")));

        alice.read().get(scenario + "/graph").then().statusCode(200)
                .body("revision", equalTo(2))
                .body("components.key", equalTo(List.of(ORDERS, USERS, CACHE)))
                .body("components[0].templateKey", equalTo("http-service"))
                .body("components[0].type", equalTo("HTTP_SERVICE"))
                .body("components[0].name", equalTo("orders-api"))
                .body("components[0].position.x", equalTo(120.5f))
                .body("components[0].position.y", equalTo(-40.0f))
                .body("components[0].profile", equalTo("STATELESS"))
                .body("components[0].parameters.responseDelayMs", equalTo(0))
                .body("components[1].parameters.responseDelayMs", equalTo(250))
                .body("components[2].profile", equalTo("DEFAULT"))
                .body("issues.code", equalTo(List.of("NO_WORKLOAD")));
        alice.read().get(scenario).then().statusCode(200).body("revision", equalTo(2));

        alice.write().body("{\"name\":\"Renamed\"}").put(scenario).then().statusCode(200).body("revision", equalTo(2));
        alice.write().body(graph(2)).put(scenario + "/graph").then().statusCode(200)
                .body("revision", equalTo(3)).body("components", hasSize(0));
    }

    @Test
    void rejectsASaveFromAStaleRevisionWithoutOverwriting() {
        ApiSession alice = ApiSession.signUp(port);
        String scenario = createScenario(alice);
        alice.write().body(graph(1, http(ORDERS, "first tab", 0, 0, 0))).put(scenario + "/graph")
                .then().statusCode(200);

        alice.write().body(graph(1, http(USERS, "second tab", 0, 0, 0))).put(scenario + "/graph")
                .then().spec(problem(409,
                        "The scenario was saved after revision 1. Reload it to continue from revision 2."));

        alice.read().get(scenario + "/graph").then()
                .body("revision", equalTo(2)).body("components.name", equalTo(List.of("first tab")));
    }

    @Test
    void acceptsOnlyOneOfSeveralSimultaneousSavesFromTheSameRevision() throws Exception {
        ApiSession alice = ApiSession.signUp(port);
        String scenario = createScenario(alice);
        int tabs = 6;
        RequestSpecification sameCsrfToken = alice.write();
        List<RequestSpecification> requests = IntStream.range(0, tabs)
                .mapToObj(tab -> given().spec(sameCsrfToken).body(graph(1, http(ORDERS, "tab " + tab, 0, 0, 0))))
                .toList();
        CountDownLatch start = new CountDownLatch(1);
        List<Callable<Integer>> saves = requests.stream().<Callable<Integer>>map(request -> () -> {
            start.await();
            return request.put(scenario + "/graph").statusCode();
        }).toList();

        ExecutorService executor = Executors.newFixedThreadPool(tabs);
        try {
            List<Future<Integer>> results = saves.stream().map(executor::submit).toList();
            start.countDown();
            List<Integer> statuses = results.stream().map(result -> {
                try {
                    return result.get();
                } catch (Exception exception) {
                    throw new IllegalStateException(exception);
                }
            }).toList();

            assertThat(statuses).containsOnly(200, 409).filteredOn(status -> status == 200).hasSize(1);
        } finally {
            executor.shutdownNow();
        }
        alice.read().get(scenario + "/graph").then().body("revision", equalTo(2)).body("components", hasSize(1));
    }

    @Test
    void savesConfigurationOutsideTheContractAndReportsItAsAnIssue() {
        ApiSession alice = ApiSession.signUp(port);
        String scenario = createScenario(alice);

        alice.write().body(graph(1, http(ORDERS, "orders-api", 0, 0, 9000))).put(scenario + "/graph")
                .then().statusCode(200)
                .body("revision", equalTo(2))
                .body("issues", hasSize(2))
                .body("issues[0].severity", equalTo("ERROR"))
                .body("issues[0].code", equalTo("PARAMETER_OUT_OF_RANGE"))
                .body("issues[0].message", equalTo("responseDelayMs must be between 0 and 5000"))
                .body("issues[0].target.kind", equalTo("COMPONENT"))
                .body("issues[0].target.key", equalTo(ORDERS))
                .body("issues[0].field", equalTo("responseDelayMs"));

        alice.read().get(scenario + "/graph").then()
                .body("components[0].parameters.responseDelayMs", equalTo(9000))
                .body("issues.code", equalTo(List.of("PARAMETER_OUT_OF_RANGE", "NO_WORKLOAD")));
    }

    @Test
    void savesConnectionsAndKeepsTheOnesAProfileChangeMakesIncompatible() {
        ApiSession alice = ApiSession.signUp(port);
        String scenario = createScenario(alice);
        String cacheAside = node(ORDERS, "http-service", "orders-api", "CACHE_ASIDE",
                "{\"responseDelayMs\":0,\"responseJitterMs\":0,\"maxConcurrentRequests\":20,\"errorRatePercent\":0,\"cacheTtlSeconds\":60}");
        String stateless = http(ORDERS, "orders-api", 0, 0, 0);

        String database = node(USERS, "postgresql", "orders-db", "DEFAULT", "{\"queryDelayMs\":0}");
        alice.write().body(graph(1, List.of(cacheAside, redis(CACHE), database),
                connection(ORDERS, "cache", CACHE), connection(ORDERS, "database", USERS)))
                .put(scenario + "/graph").then().statusCode(200)
                .body("connections", hasSize(2))
                .body("issues.code", equalTo(List.of("NO_WORKLOAD")));
        alice.read().get(scenario + "/graph").then()
                .body("connections[0].sourceKey", equalTo(ORDERS))
                .body("connections[0].port", equalTo("cache"))
                .body("connections[0].targetKey", equalTo(CACHE));

        alice.write().body(graph(2, List.of(stateless, redis(CACHE)), connection(ORDERS, "cache", CACHE)))
                .put(scenario + "/graph").then().statusCode(200)
                .body("connections", hasSize(1))
                .body("issues", hasSize(2))
                .body("issues[0].code", equalTo("UNKNOWN_PORT"))
                .body("issues[0].message", equalTo("orders-api has no port cache in profile STATELESS"))
                .body("issues[0].target.kind", equalTo("CONNECTION"))
                .body("issues[0].target.key", equalTo(ORDERS + ":cache:" + CACHE))
                .body("issues[0].field", equalTo("cache"));

        alice.write().body(graph(3, List.of(stateless)))
                .put(scenario + "/graph").then().statusCode(200)
                .body("components", hasSize(1))
                .body("connections", hasSize(0))
                .body("issues.code", equalTo(List.of("NO_WORKLOAD")));
    }

    @Test
    void savesAGraphWithErrorsAndLeavesOnlyAnAllowedWarningOnceCorrected() {
        ApiSession alice = ApiSession.signUp(port);
        String scenario = createScenario(alice);
        String gateway = node(ORDERS, "http-service", "gateway", "DOWNSTREAM_HTTP",
                "{\"responseDelayMs\":0,\"responseJitterMs\":0,\"maxConcurrentRequests\":20,\"errorRatePercent\":0,\"downstreamTimeoutMs\":3000}");
        String producer = node(USERS, "http-service", "tasks-api", "QUEUE_PRODUCER",
                "{\"responseDelayMs\":0,\"responseJitterMs\":0,\"maxConcurrentRequests\":20,\"errorRatePercent\":0}");
        String broker = node(BROKER, "rabbitmq", "tasks", "DEFAULT", "{}");

        alice.read().get(scenario + "/graph").then().statusCode(200)
                .body("issues.code", equalTo(List.of("EMPTY_SCENARIO")))
                .body("issues[0].target.kind", equalTo("SCENARIO"));

        alice.write().body(graph(1, List.of(gateway, producer, broker), connection(ORDERS, "downstream", ORDERS)))
                .put(scenario + "/graph").then().statusCode(200)
                .body("revision", equalTo(2))
                .body("issues.code", equalTo(List.of("MISSING_CONNECTION", "DEPENDENCY_CYCLE", "NO_WORKLOAD")))
                .body("issues.severity", equalTo(List.of("ERROR", "ERROR", "WARNING")))
                .body("issues[0].target.key", equalTo(USERS))
                .body("issues[0].field", equalTo("queue"))
                .body("issues[1].target.key", equalTo(ORDERS + ":downstream:" + ORDERS));

        alice.write().body(graph(2, List.of(gateway, producer, broker),
                connection(ORDERS, "downstream", USERS), connection(USERS, "queue", BROKER)))
                .put(scenario + "/graph").then().statusCode(200)
                .body("issues.code", equalTo(List.of("NO_CONSUMER", "NO_WORKLOAD")))
                .body("issues[0].severity", equalTo("WARNING"))
                .body("issues[0].target.key", equalTo(BROKER));
    }

    @Test
    void rejectsConnectionsToNodesOutsideTheGraphWithoutSaving() {
        ApiSession alice = ApiSession.signUp(port);
        String scenario = createScenario(alice);
        String otherScenario = createScenario(alice);
        alice.write().body(graph(1, redis(USERS))).put(otherScenario + "/graph").then().statusCode(200);

        alice.write().body(graph(1, List.of(http(ORDERS, "orders-api", 0, 0, 0)),
                connection(ORDERS, "downstream", USERS), connection(ORDERS, "downstream", USERS)))
                .put(scenario + "/graph")
                .then().spec(problem(400, String.join("; ",
                        "Connection orders-api.downstream → " + USERS + ": target is not a node of this scenario",
                        "Connection orders-api.downstream → " + USERS + ": target is not a node of this scenario",
                        "Connection orders-api.downstream → " + USERS + ": appears more than once")));

        alice.read().get(scenario + "/graph").then()
                .body("revision", equalTo(1)).body("components", hasSize(0)).body("connections", hasSize(0));
    }

    @Test
    void rejectsStructuralProblemsWithoutSaving() {
        ApiSession alice = ApiSession.signUp(port);
        String scenario = createScenario(alice);

        alice.write().body(graph(1, node(ORDERS, "docker-image", "evil", "DEFAULT", "{}"))).put(scenario + "/graph")
                .then().spec(problem(400, "Component evil: unknown or disabled template docker-image"));
        alice.write().body(graph(1, node(ORDERS, "load-generator", "load", "CONSTANT_HTTP", "{}")))
                .put(scenario + "/graph")
                .then().spec(problem(400, "Component load: unknown or disabled template load-generator"));
        alice.write().body(graph(1, redis(ORDERS), redis(ORDERS))).put(scenario + "/graph")
                .then().spec(problem(400, "Component " + ORDERS + " appears more than once"));
        alice.write().body(graph(1, node(ORDERS, "http-service", "orders-api", "STATELESS",
                "{\"responseDelayMs\":250.5}"))).put(scenario + "/graph").then().statusCode(400);

        alice.read().get(scenario + "/graph").then().body("revision", equalTo(1)).body("components", hasSize(0));
    }

    @ParameterizedTest
    @ValueSource(strings = { "image", "command", "ports", "type", "contractVersion", "id" })
    void rejectsFieldsOutsideTheGraphContract(String field) {
        ApiSession alice = ApiSession.signUp(port);
        String scenario = createScenario(alice);
        String tampered = """
                {"key":"%s","templateKey":"redis","name":"cache","position":{"x":0,"y":0},
                 "profile":null,"parameters":{},"%s":"nginx:latest"}
                """.formatted(ORDERS, field);

        alice.write().body(graph(1, tampered)).put(scenario + "/graph").then().statusCode(400);
        alice.write().body("{\"revision\":1,\"components\":[],\"connections\":[],\"" + field + "\":1}")
                .put(scenario + "/graph").then().statusCode(400);
        alice.write().body(graph(1, List.of(redis(ORDERS)), """
                {"sourceKey":"%s","port":"cache","targetKey":"%s","%s":1}
                """.formatted(ORDERS, ORDERS, field))).put(scenario + "/graph").then().statusCode(400);
        alice.write().body("{\"components\":[],\"connections\":[]}").put(scenario + "/graph").then().statusCode(400);
        alice.write().body("{\"revision\":1,\"components\":[]}").put(scenario + "/graph").then().statusCode(400);

        alice.read().get(scenario + "/graph").then().body("revision", equalTo(1));
    }

    @Test
    void hidesTheGraphOfOtherAccountsAndProjects() {
        ApiSession alice = ApiSession.signUp(port);
        ApiSession bob = ApiSession.signUp(port);
        String scenario = createScenario(alice);
        String bobProject = "/api/v1/projects/" + createProject(bob);
        String scenarioId = scenario.substring(scenario.lastIndexOf('/') + 1);

        bob.read().get(scenario + "/graph").then().spec(problem(404, "Project not found"));
        bob.write().body(graph(1)).put(scenario + "/graph").then().spec(problem(404, "Project not found"));
        bob.write().body(graph(1)).put(bobProject + "/scenarios/" + scenarioId + "/graph")
                .then().spec(problem(404, "Scenario not found"));
        given().port(port).get(scenario + "/graph").then().statusCode(401);

        alice.read().get(scenario + "/graph").then().body("revision", equalTo(1));
    }

    @Test
    void savesTheLoadWithTheGraphAndReportsItsProblemsOnTheLoad() {
        ApiSession alice = ApiSession.signUp(port);
        String scenario = createScenario(alice);
        String orders = http(ORDERS, "orders-api", 0, 0, 0);

        alice.write().body(graphWithLoad(1, List.of(orders), load("\"" + ORDERS + "\"", 10, 42)))
                .put(scenario + "/graph")
                .then().statusCode(200)
                .body("revision", equalTo(2))
                .body("issues", hasSize(0));
        alice.read().get(scenario + "/graph").then()
                .body("workload.targetKey", equalTo(ORDERS))
                .body("workload.profile", equalTo("CONSTANT_HTTP"))
                .body("workload.parameters.requestsPerSecond", equalTo(10))
                .body("workload.parameters.virtualUsers", equalTo(5))
                .body("workload.parameters.durationSeconds", equalTo(60))
                .body("workload.seed", equalTo(42));

        alice.write().body(graphWithLoad(2, List.of(orders), load("null", 500, 42))).put(scenario + "/graph")
                .then().statusCode(200)
                .body("workload.parameters.requestsPerSecond", equalTo(500))
                .body("issues.code", equalTo(List.of("PARAMETER_OUT_OF_RANGE", "WORKLOAD_WITHOUT_TARGET")))
                .body("issues[0].message", equalTo("requestsPerSecond must be between 1 and 50"))
                .body("issues[0].target.kind", equalTo("WORKLOAD"))
                .body("issues[0].field", equalTo("requestsPerSecond"))
                .body("issues[1].field", equalTo("targetKey"));

        alice.write().body(graph(3, List.of(orders))).put(scenario + "/graph").then().statusCode(200)
                .body("workload", equalTo(null))
                .body("issues.code", equalTo(List.of("NO_WORKLOAD")));
    }

    @Test
    void keepsWhereTheLoadStandsAndLeavesItWithoutAPositionWhenNoneIsSent() {
        ApiSession alice = ApiSession.signUp(port);
        String scenario = createScenario(alice);
        List<String> orders = List.of(http(ORDERS, "orders-api", 0, 0, 0));
        String load = load("\"" + ORDERS + "\"", 10, 42).strip();

        alice.write().body(graphWithLoad(1, orders, load)).put(scenario + "/graph").then().statusCode(200);
        alice.read().get(scenario + "/graph").then()
                .body("workload.targetKey", equalTo(ORDERS)).body("workload.position", equalTo(null));

        String moved = load.replaceFirst("\\}$", ",\"position\":{\"x\":-320.5,\"y\":640}}");
        alice.write().body(graphWithLoad(2, orders, moved)).put(scenario + "/graph").then().statusCode(200);
        alice.read().get(scenario + "/graph").then()
                .body("workload.position.x", equalTo(-320.5f)).body("workload.position.y", equalTo(640.0f));
    }

    @Test
    void rejectsALoadOutsideTheGraphOrContractWithoutSaving() {
        ApiSession alice = ApiSession.signUp(port);
        String scenario = createScenario(alice);
        List<String> orders = List.of(http(ORDERS, "orders-api", 0, 0, 0));

        alice.write().body(graphWithLoad(1, orders, load("\"" + USERS + "\"", 10, 42))).put(scenario + "/graph")
                .then().spec(problem(400, "Workload: target is not a node of this scenario"));
        alice.write().body(graphWithLoad(1, orders, """
                {"targetKey":null,"profile":"CONSTANT_HTTP","parameters":{},"seed":1,"script":"export default"}
                """)).put(scenario + "/graph").then().statusCode(400);
        alice.write().body(graphWithLoad(1, orders, """
                {"targetKey":null,"profile":"CONSTANT_HTTP","parameters":{}}
                """)).put(scenario + "/graph").then().statusCode(400);

        alice.read().get(scenario + "/graph").then()
                .body("revision", equalTo(1)).body("components", hasSize(0)).body("workload", equalTo(null));
    }

    private static String graph(int revision, String... components) {
        return graph(revision, List.of(components));
    }

    private static String graph(int revision, List<String> components, String... connections) {
        return "{\"revision\":" + revision + ",\"components\":[" + String.join(",", components)
                + "],\"connections\":[" + String.join(",", connections) + "]}";
    }

    private static String graphWithLoad(int revision, List<String> components, String workload) {
        return "{\"revision\":" + revision + ",\"components\":[" + String.join(",", components)
                + "],\"connections\":[],\"workload\":" + workload + "}";
    }

    private static String load(String target, int requestsPerSecond, int seed) {
        return """
                {"targetKey":%s,"profile":"CONSTANT_HTTP",
                 "parameters":{"requestsPerSecond":%d,"virtualUsers":5,"durationSeconds":60},"seed":%d}
                """.formatted(target, requestsPerSecond, seed);
    }

    private static String connection(String source, String port, String target) {
        return """
                {"sourceKey":"%s","port":"%s","targetKey":"%s"}
                """.formatted(source, port, target);
    }

    private static String http(String key, String name, double x, double y, int delay) {
        return """
                {"key":"%s","templateKey":"http-service","name":"%s","position":{"x":%s,"y":%s},
                 "profile":"STATELESS","parameters":{"responseDelayMs":%d,"responseJitterMs":0,"maxConcurrentRequests":20,"errorRatePercent":0}}
                """.formatted(key, name, x, y, delay);
    }

    private static String redis(String key) {
        return node(key, "redis", "cache", "DEFAULT", "{}");
    }

    private static String node(String key, String template, String name, String profile, String parameters) {
        return """
                {"key":"%s","templateKey":"%s","name":"%s","position":{"x":0,"y":0},
                 "profile":"%s","parameters":%s}
                """.formatted(key, template, name, profile, parameters);
    }

    private String createScenario(ApiSession session) {
        String scenarios = "/api/v1/projects/" + createProject(session) + "/scenarios";
        long id = session.write().body("{\"name\":\"Cold cache\"}").post(scenarios)
                .then().statusCode(201).extract().jsonPath().getLong("id");
        return scenarios + "/" + id;
    }

    private long createProject(ApiSession session) {
        return session.write().body("{\"name\":\"Cache lab\"}").post("/api/v1/projects")
                .then().statusCode(201).extract().jsonPath().getLong("id");
    }
}
