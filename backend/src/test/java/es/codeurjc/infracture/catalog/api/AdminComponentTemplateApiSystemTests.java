package es.codeurjc.infracture.catalog.api;

import static es.codeurjc.infracture.shared.api.ProblemResponses.problem;
import static io.restassured.RestAssured.given;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.empty;
import static org.hamcrest.Matchers.equalTo;
import static org.hamcrest.Matchers.hasItem;
import static org.hamcrest.Matchers.not;

import es.codeurjc.infracture.execution.application.RuntimeEngine;
import es.codeurjc.infracture.execution.application.ServiceProbe;
import io.restassured.filter.cookie.CookieFilter;
import io.restassured.http.ContentType;
import io.restassured.specification.RequestSpecification;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@TestPropertySource(locations = "classpath:admin-test.properties", properties = {
        "infracture.execution.reconciler.enabled=false",
        "infracture.execution.cleanup-retry-pause=0s",
        "infracture.execution.events.poll-interval=1h" })
@Testcontainers
class AdminComponentTemplateApiSystemTests {

    private static final String ADMIN_EMAIL = "admin@example.com";
    private static final String ADMIN_PASSWORD = "A secure initial admin 2026!";
    private static final String USER_PASSWORD = "A secure integration password 2026!";
    private static final AtomicInteger ACCOUNTS = new AtomicInteger();

    @Container
    @ServiceConnection
    static final PostgreSQLContainer postgres = new PostgreSQLContainer("postgres:18.7-alpine");

    @LocalServerPort
    private int port;

    @Autowired
    private JdbcTemplate jdbc;

    @MockitoBean
    private RuntimeEngine engine;

    @MockitoBean
    private ServiceProbe probe;

    @Test
    void enforcesAuthenticationRoleAndCsrfAcrossCatalogueAdminAndPublicContractEndpoints() {
        CookieFilter ordinary = registerOrdinaryUser();
        CookieFilter admin = login(ADMIN_EMAIL, ADMIN_PASSWORD);

        // Anonymous visitor -> 200 on public contracts, 401 on admin endpoints
        given().port(port).get("/api/v1/component-contracts")
                .then().statusCode(200)
                .body("type", contains("HTTP_SERVICE", "WORKER", "POSTGRESQL", "REDIS", "RABBITMQ", "LOAD_BALANCER"));
        given().port(port).get("/api/v1/admin/component-templates").then().statusCode(401);
        write(new CookieFilter()).body("{\"enabled\":false}")
                .patch("/api/v1/admin/component-templates/redis").then().statusCode(401);

        // Ordinary user -> 403 on admin endpoints
        given().port(port).filter(ordinary).get("/api/v1/admin/component-templates")
                .then().spec(problem(403, "You do not have permission to perform this action."));
        write(ordinary).body("{\"name\":\"Hijacked\"}")
                .patch("/api/v1/admin/component-templates/redis")
                .then().spec(problem(403, "You do not have permission to perform this action."));
        write(ordinary).body("{\"enabled\":false}")
                .patch("/api/v1/admin/component-templates/redis")
                .then().spec(problem(403, "You do not have permission to perform this action."));

        // Admin write without CSRF token -> 403
        given().port(port).filter(admin).contentType(ContentType.JSON).body("{\"enabled\":false}")
                .patch("/api/v1/admin/component-templates/redis")
                .then().statusCode(403);
    }

    @Test
    void adminListsFixedCatalogueRenamesAndTogglesAvailability() {
        CookieFilter admin = login(ADMIN_EMAIL, ADMIN_PASSWORD);

        given().port(port).filter(admin).get("/api/v1/admin/component-templates")
                .then().statusCode(200)
                .body("key", contains("http-service", "load-balancer", "postgresql", "rabbitmq", "redis", "worker"))
                .body("enabled", contains(true, true, true, true, true, true));

        try {
            write(admin).body("{\"name\":\"  Cafe\\u0301 Cache  \"}")
                    .patch("/api/v1/admin/component-templates/redis")
                    .then().statusCode(200)
                    .body("key", equalTo("redis"))
                    .body("name", equalTo("Caf\u00e9 Cache"))
                    .body("type", equalTo("REDIS"))
                    .body("enabled", equalTo(true));

            write(admin).body("{\"enabled\":false}")
                    .patch("/api/v1/admin/component-templates/redis")
                    .then().statusCode(200)
                    .body("name", equalTo("Caf\u00e9 Cache"))
                    .body("enabled", equalTo(false));

            write(admin).body("{\"name\":\"Redis\",\"enabled\":true}")
                    .patch("/api/v1/admin/component-templates/redis")
                    .then().statusCode(200)
                    .body("name", equalTo("Redis"))
                    .body("enabled", equalTo(true));
        } finally {
            write(admin).body("{\"name\":\"Redis\",\"enabled\":true}")
                    .patch("/api/v1/admin/component-templates/redis")
                    .then().statusCode(200);
        }

        write(admin).body("{\"enabled\":false}")
                .patch("/api/v1/admin/component-templates/does-not-exist")
                .then().spec(problem(404, "Component template not found"));
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "{}",
            "{\"name\":\"   \"}",
            "{\"name\":\"This template name is way too long for 30 chars\"}",
            "{\"name\":\"Edited\",\"type\":\"REDIS\"}",
            "{\"name\":\"Edited\",\"key\":\"renamed-key\"}",
            "{\"name\":\"Edited\",\"initialConfiguration\":{\"profile\":\"STATELESS\",\"parameters\":{\"responseDelayMs\":10}}}",
            "{\"name\":\"Edited\",\"image\":\"nginx:latest\"}",
            "{\"name\":\"Edited\",\"command\":[\"sh\",\"-c\",\"id\"]}",
            "{\"name\":\"Edited\",\"contract\":{\"version\":99}}",
            "{\"name\":\"Edited\",\"role\":\"ADMIN\"}",
            "{\"name\":\"Edited\",\"id\":999}"
    })
    void rejectsForbiddenFieldsAndInvalidNamesOnPatch(String payload) {
        CookieFilter admin = login(ADMIN_EMAIL, ADMIN_PASSWORD);

        write(admin).body(payload).patch("/api/v1/admin/component-templates/http-service")
                .then().statusCode(400);

        given().port(port).filter(admin).get("/api/v1/admin/component-templates")
                .then().statusCode(200)
                .body("find { it.key == 'http-service' }.name", equalTo("HTTP Service"))
                .body("find { it.key == 'http-service' }.type", equalTo("HTTP_SERVICE"))
                .body("find { it.key == 'http-service' }.enabled", equalTo(true));
    }

    @Test
    void disablingTemplateBlocksNewNodesAndRunWhileKeepingExistingScenarioEditableAndPublic() {
        CookieFilter admin = login(ADMIN_EMAIL, ADMIN_PASSWORD);
        CookieFilter owner = registerOrdinaryUser();

        long projectId = write(owner).body("""
                {"name":"Availability Project","description":"Public project"}
                """).post("/api/v1/projects").then().statusCode(201).extract().jsonPath().getLong("id");
        write(owner).body("{\"visibility\":\"PUBLIC\"}")
                .put("/api/v1/projects/%d/visibility".formatted(projectId))
                .then().statusCode(200);
        long scenarioId = write(owner).body("""
                {"name":"Availability Scenario","description":""}
                """).post("/api/v1/projects/" + projectId + "/scenarios")
                .then().statusCode(201).extract().jsonPath().getLong("id");

        UUID existingNode = UUID.randomUUID();
        write(owner).body("""
                {
                  "revision": 1,
                  "components": [{
                    "key": "%s",
                    "templateKey": "http-service",
                    "name": "Orders API",
                    "position": {"x": 120, "y": 140},
                    "profile": "STATELESS",
                    "parameters": {"responseDelayMs": 50, "responseJitterMs": 0, "maxConcurrentRequests": 20, "errorRatePercent": 0}
                  }],
                  "connections": [],
                  "workload": null
                }
                """.formatted(existingNode))
                .put("/api/v1/projects/%d/scenarios/%d/graph".formatted(projectId, scenarioId))
                .then().statusCode(200);

        Long executionId = null;
        try {
            // Admin disables http-service.
            write(admin).body("{\"enabled\":false}")
                    .patch("/api/v1/admin/component-templates/http-service")
                    .then().statusCode(200)
                    .body("enabled", equalTo(false));

            // Public catalogue omits disabled template, while contracts remain available.
            given().port(port).get("/api/v1/component-templates")
                    .then().statusCode(200)
                    .body("content.key", not(hasItem("http-service")));
            given().port(port).get("/api/v1/component-contracts")
                    .then().statusCode(200)
                    .body("type", hasItem("HTTP_SERVICE"));

            // Adding a NEW node of the disabled template is rejected with 400.
            UUID rejectedNode = UUID.randomUUID();
            write(owner).body("""
                    {
                      "revision": 2,
                      "components": [
                        {
                          "key": "%s",
                          "templateKey": "http-service",
                          "name": "Orders API",
                          "position": {"x": 120, "y": 140},
                          "profile": "STATELESS",
                          "parameters": {"responseDelayMs": 50, "responseJitterMs": 0, "maxConcurrentRequests": 20, "errorRatePercent": 0}
                        },
                        {
                          "key": "%s",
                          "templateKey": "http-service",
                          "name": "Second API",
                          "position": {"x": 360, "y": 140},
                          "profile": "STATELESS",
                          "parameters": {"responseDelayMs": 0, "responseJitterMs": 0, "maxConcurrentRequests": 20, "errorRatePercent": 0}
                        }
                      ],
                      "connections": [],
                      "workload": null
                    }
                    """.formatted(existingNode, rejectedNode))
                    .put("/api/v1/projects/%d/scenarios/%d/graph".formatted(projectId, scenarioId))
                    .then().statusCode(400);

            // Editing and saving the EXISTING node succeeds, reporting TEMPLATE_DISABLED ERROR.
            write(owner).body("""
                    {
                      "revision": 2,
                      "components": [{
                        "key": "%s",
                        "templateKey": "http-service",
                        "name": "Orders API",
                        "position": {"x": 120, "y": 140},
                        "profile": "STATELESS",
                        "parameters": {"responseDelayMs": 120, "responseJitterMs": 0, "maxConcurrentRequests": 20, "errorRatePercent": 0}
                      }],
                      "connections": [],
                      "workload": null
                    }
                    """.formatted(existingNode))
                    .put("/api/v1/projects/%d/scenarios/%d/graph".formatted(projectId, scenarioId))
                    .then().statusCode(200)
                    .body("revision", equalTo(3))
                    .body("components[0].parameters.responseDelayMs", equalTo(120))
                    .body("issues.find { it.code == 'TEMPLATE_DISABLED' }.severity", equalTo("ERROR"))
                    .body("issues.find { it.code == 'TEMPLATE_DISABLED' }.target.key",
                            equalTo(existingNode.toString()));

            // Anonymous public viewer still reads the scenario graph intact.
            given().port(port)
                    .get("/api/v1/public/projects/%d/scenarios/%d/graph".formatted(projectId, scenarioId))
                    .then().statusCode(200)
                    .body("components[0].type", equalTo("HTTP_SERVICE"))
                    .body("components[0].profile", equalTo("STATELESS"))
                    .body("components[0].parameters.responseDelayMs", equalTo(120));

            // Running the saved scenario while its template is disabled is blocked with 422.
            write(owner).body("{\"revision\":3}")
                    .post("/api/v1/projects/%d/scenarios/%d/executions".formatted(projectId, scenarioId))
                    .then().statusCode(422)
                    .body("issues.find { it.code == 'TEMPLATE_DISABLED' }.severity", equalTo("ERROR"));

            // Admin re-enables http-service -> Run succeeds immediately without re-saving, and new nodes are allowed.
            write(admin).body("{\"enabled\":true}")
                    .patch("/api/v1/admin/component-templates/http-service")
                    .then().statusCode(200)
                    .body("enabled", equalTo(true));

            given().port(port).get("/api/v1/component-templates")
                    .then().statusCode(200)
                    .body("content.key", hasItem("http-service"));

            given().port(port).filter(owner)
                    .get("/api/v1/projects/%d/scenarios/%d/graph".formatted(projectId, scenarioId))
                    .then().statusCode(200)
                    .body("issues.findAll { it.severity == 'ERROR' }", empty());

            executionId = write(owner).body("{\"revision\":3}")
                    .post("/api/v1/projects/%d/scenarios/%d/executions".formatted(projectId, scenarioId))
                    .then().statusCode(202)
                    .body("scenarioRevision", equalTo(3))
                    .extract().jsonPath().getLong("id");
            releaseExecution(executionId);

            write(owner).body("""
                    {
                      "revision": 3,
                      "components": [
                        {
                          "key": "%s",
                          "templateKey": "http-service",
                          "name": "Orders API",
                          "position": {"x": 120, "y": 140},
                          "profile": "STATELESS",
                          "parameters": {"responseDelayMs": 120, "responseJitterMs": 0, "maxConcurrentRequests": 20, "errorRatePercent": 0}
                        },
                        {
                          "key": "%s",
                          "templateKey": "http-service",
                          "name": "Second API",
                          "position": {"x": 360, "y": 140},
                          "profile": "STATELESS",
                          "parameters": {"responseDelayMs": 0, "responseJitterMs": 0, "maxConcurrentRequests": 20, "errorRatePercent": 0}
                        }
                      ],
                      "connections": [],
                      "workload": null
                    }
                    """.formatted(existingNode, rejectedNode))
                    .put("/api/v1/projects/%d/scenarios/%d/graph".formatted(projectId, scenarioId))
                    .then().statusCode(200)
                    .body("revision", equalTo(4));
        } finally {
            if (executionId != null) {
                releaseExecution(executionId);
            }
            write(admin).body("{\"name\":\"HTTP Service\",\"enabled\":true}")
                    .patch("/api/v1/admin/component-templates/http-service")
                    .then().statusCode(200);
        }
    }

    @Test
    void outOfRangePersistedParameterBlocksRunUntilFixedWithoutAlteringPriorExecutionSnapshot() {
        CookieFilter owner = registerOrdinaryUser();

        long projectId = write(owner).body("""
                {"name":"Migration Validation Project","description":"Out-of-range check"}
                """).post("/api/v1/projects").then().statusCode(201).extract().jsonPath().getLong("id");
        long scenarioId = write(owner).body("""
                {"name":"Migration Scenario","description":""}
                """).post("/api/v1/projects/" + projectId + "/scenarios")
                .then().statusCode(201).extract().jsonPath().getLong("id");

        UUID nodeKey = UUID.randomUUID();
        write(owner).body("""
                {
                  "revision": 1,
                  "components": [{
                    "key": "%s",
                    "templateKey": "http-service",
                    "name": "Checkout API",
                    "position": {"x": 100, "y": 100},
                    "profile": "STATELESS",
                    "parameters": {"responseDelayMs": 50, "responseJitterMs": 0, "maxConcurrentRequests": 20, "errorRatePercent": 0}
                  }],
                  "connections": [],
                  "workload": null
                }
                """.formatted(nodeKey))
                .put("/api/v1/projects/%d/scenarios/%d/graph".formatted(projectId, scenarioId))
                .then().statusCode(200);

        Long firstExecutionId = null;
        Long secondExecutionId = null;
        try {
            // Run revision 2 and capture historical snapshot.
            firstExecutionId = write(owner).body("{\"revision\":2}")
                    .post("/api/v1/projects/%d/scenarios/%d/executions".formatted(projectId, scenarioId))
                    .then().statusCode(202)
                    .extract().jsonPath().getLong("id");
            releaseExecution(firstExecutionId);

            // Persist an out-of-range parameter (simulating an unconvertible migrated value).
            write(owner).body("""
                    {
                      "revision": 2,
                      "components": [{
                        "key": "%s",
                        "templateKey": "http-service",
                        "name": "Checkout API",
                        "position": {"x": 100, "y": 100},
                        "profile": "STATELESS",
                        "parameters": {"responseDelayMs": 9999, "responseJitterMs": 0, "maxConcurrentRequests": 20, "errorRatePercent": 0}
                      }],
                      "connections": [],
                      "workload": null
                    }
                    """.formatted(nodeKey))
                    .put("/api/v1/projects/%d/scenarios/%d/graph".formatted(projectId, scenarioId))
                    .then().statusCode(200)
                    .body("revision", equalTo(3))
                    .body("components[0].parameters.responseDelayMs", equalTo(9999))
                    .body("issues.find { it.code == 'PARAMETER_OUT_OF_RANGE' }.severity", equalTo("ERROR"))
                    .body("issues.find { it.code == 'PARAMETER_OUT_OF_RANGE' }.target.key",
                            equalTo(nodeKey.toString()))
                    .body("issues.find { it.code == 'PARAMETER_OUT_OF_RANGE' }.field", equalTo("responseDelayMs"));

            // Run is blocked with 422 while the error remains.
            write(owner).body("{\"revision\":3}")
                    .post("/api/v1/projects/%d/scenarios/%d/executions".formatted(projectId, scenarioId))
                    .then().statusCode(422);

            // Owner fixes the value -> Run succeeds again.
            write(owner).body("""
                    {
                      "revision": 3,
                      "components": [{
                        "key": "%s",
                        "templateKey": "http-service",
                        "name": "Checkout API",
                        "position": {"x": 100, "y": 100},
                        "profile": "STATELESS",
                        "parameters": {"responseDelayMs": 100, "responseJitterMs": 0, "maxConcurrentRequests": 20, "errorRatePercent": 0}
                      }],
                      "connections": [],
                      "workload": null
                    }
                    """.formatted(nodeKey))
                    .put("/api/v1/projects/%d/scenarios/%d/graph".formatted(projectId, scenarioId))
                    .then().statusCode(200)
                    .body("revision", equalTo(4))
                    .body("issues.findAll { it.severity == 'ERROR' }", empty());

            secondExecutionId = write(owner).body("{\"revision\":4}")
                    .post("/api/v1/projects/%d/scenarios/%d/executions".formatted(projectId, scenarioId))
                    .then().statusCode(202)
                    .extract().jsonPath().getLong("id");

            // Prior execution snapshot stays completely unchanged.
            Integer firstSnapshotDelay = jdbc.queryForObject(
                    "SELECT (parameters ->> 'responseDelayMs')::int FROM executed_components WHERE execution_id = ?",
                    Integer.class, firstExecutionId);
            Integer secondSnapshotDelay = jdbc.queryForObject(
                    "SELECT (parameters ->> 'responseDelayMs')::int FROM executed_components WHERE execution_id = ?",
                    Integer.class, secondExecutionId);
            assertThat(firstSnapshotDelay).isEqualTo(50);
            assertThat(secondSnapshotDelay).isEqualTo(100);
        } finally {
            if (firstExecutionId != null) {
                releaseExecution(firstExecutionId);
            }
            if (secondExecutionId != null) {
                releaseExecution(secondExecutionId);
            }
        }
    }

    private void releaseExecution(long executionId) {
        jdbc.update("""
                UPDATE executions
                SET phase = 'RELEASED',
                    outcome = COALESCE(outcome, 'COMPLETED'),
                    released_at = COALESCE(released_at, NOW()),
                    updated_at = NOW()
                WHERE id = ?
                """, executionId);
    }

    private CookieFilter registerOrdinaryUser() {
        int n = ACCOUNTS.incrementAndGet();
        String username = "cat_user_" + n;
        String email = username + "@example.com";
        CookieFilter cookies = new CookieFilter();
        csrf(cookies).contentType(ContentType.JSON).body("""
                {"username":"%s","displayName":"Catalogue User","email":"%s","password":"%s"}
                """.formatted(username, email, USER_PASSWORD))
                .post("/api/v1/users").then().statusCode(201);
        csrf(cookies).contentType(ContentType.JSON).body("""
                {"email":"%s","password":"%s"}
                """.formatted(email, USER_PASSWORD))
                .post("/api/v1/auth/login").then().statusCode(200);
        return cookies;
    }

    private CookieFilter login(String email, String password) {
        CookieFilter cookies = new CookieFilter();
        csrf(cookies).contentType(ContentType.JSON).body("""
                {"email":"%s","password":"%s"}
                """.formatted(email, password))
                .post("/api/v1/auth/login").then().statusCode(200);
        return cookies;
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
