package es.codeurjc.infracture.shared.api;

import static es.codeurjc.infracture.shared.api.ProblemResponses.problem;
import static io.restassured.RestAssured.given;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.equalTo;
import static org.hamcrest.Matchers.not;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.reset;

import es.codeurjc.infracture.identity.persistence.UserRepository;
import es.codeurjc.infracture.shared.TestDatabase;
import io.restassured.http.ContentType;
import io.restassured.http.Cookies;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.http.HttpHeaders;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;

@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@TestPropertySource("classpath:admin-test.properties")
class SpaAndErrorContractApiSystemTests {

    static final TestDatabase testDatabase = TestDatabase.create();

    @TempDir
    static Path staticDir;

    @BeforeAll
    static void createStaticFixture() throws IOException {
        Files.writeString(staticDir.resolve("index.html"), "<!doctype html><div id=\"root\">infracture-spa</div>");
        Path assetsDir = Files.createDirectories(staticDir.resolve("assets"));
        Files.writeString(assetsDir.resolve("app.js"), "console.log('infracture');");
    }

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        testDatabase.register(registry);
        registry.add("spring.web.resources.static-locations", () -> staticDir.toUri().toString());
    }

    @LocalServerPort
    private int port;

    @MockitoSpyBean
    private UserRepository users;

    @Test
    void returnsProblemJsonInsteadOfWhitelabelForServletErrorDispatch() {
        given()
                .port(port)
                .urlEncodingEnabled(false)
                .accept("text/html")
                .when()
                .get("/api/v1/projects;invalid=1")
                .then()
                .spec(problem(400, equalTo("Bad Request")))
                .body(not(containsString("Whitelabel")))
                .body(not(containsString("infracture-spa")));
    }

    @Test
    void returnsNotFoundForDirectAuthenticatedErrorRequest() {
        Cookies user = registerAndSignIn("errdir");

        given()
                .port(port)
                .cookies(user)
                .accept("text/html")
                .when()
                .get("/error")
                .then()
                .spec(problem(404, equalTo("Not Found")))
                .body(not(containsString("Whitelabel")))
                .body(not(containsString("infracture-spa")));
    }

    @Test
    void preservesDeepSpaRoutesAndDistinguishesApiErrorsAndPrivateResources() {
        Cookies owner = registerAndSignIn("owner");
        Cookies other = registerAndSignIn("other");

        int privateProjectId = given()
                .port(port)
                .cookies(owner)
                .header("X-XSRF-TOKEN", owner.getValue("XSRF-TOKEN"))
                .contentType(ContentType.JSON)
                .body(Map.of("name", "Private SPA lab", "description", "Hidden from other users"))
                .when()
                .post("/api/v1/projects")
                .then()
                .statusCode(201)
                .extract()
                .path("id");

        for (String route : new String[] { "/discover", "/catalogue", "/projects/" + privateProjectId,
                "/unknown-page" }) {
            given()
                    .port(port)
                    .cookies(owner)
                    .accept("text/html")
                    .when()
                    .get(route)
                    .then()
                    .statusCode(200)
                    .contentType(containsString("text/html"))
                    .header(HttpHeaders.CACHE_CONTROL, containsString("no-cache"))
                    .body(containsString("infracture-spa"));
        }

        // Unauthenticated unknown API -> 401 ProblemDetail (never SPA HTML)
        given()
                .port(port)
                .accept("text/html")
                .when()
                .get("/api/v1/does-not-exist")
                .then()
                .spec(problem(401, "Authentication is required."))
                .body(not(containsString("infracture-spa")));

        // Authenticated unknown API -> 404 ProblemDetail (never SPA HTML)
        given()
                .port(port)
                .cookies(owner)
                .accept("text/html")
                .when()
                .get("/api/v1/does-not-exist")
                .then()
                .spec(problem(404, "The requested resource does not exist."))
                .body(not(containsString("infracture-spa")));

        // Admin API as ordinary user -> 403 ProblemDetail
        given()
                .port(port)
                .cookies(other)
                .when()
                .get("/api/v1/admin/users")
                .then()
                .spec(problem(403, "You do not have permission to perform this action."));

        // Foreign private resource -> 404 ProblemDetail identical in status/detail to nonexistent resource
        String foreignDetail = given()
                .port(port)
                .cookies(other)
                .when()
                .get("/api/v1/projects/" + privateProjectId)
                .then()
                .spec(problem(404, containsString("Project")))
                .extract()
                .path("detail");

        given()
                .port(port)
                .cookies(other)
                .when()
                .get("/api/v1/projects/999999")
                .then()
                .spec(problem(404, equalTo(foreignDetail)));
    }

    @Test
    void returnsProblemJson500WhenSessionLookupFailsWithoutBreakingSpaRefresh() {
        Cookies user = registerAndSignIn("outage");
        try {
            doThrow(new DataAccessResourceFailureException("Simulated database outage"))
                    .when(users)
                    .findById(anyLong());

            // Browser deep-route refresh still delivers the SPA shell so the client can render a 500 recovery page.
            given()
                    .port(port)
                    .cookies(user)
                    .accept("text/html")
                    .when()
                    .get("/projects")
                    .then()
                    .statusCode(200)
                    .contentType(containsString("text/html"))
                    .body(containsString("infracture-spa"));

            // Session check fails with 500 ProblemDetail (never 401, never Whitelabel, never leaking the DB message).
            given()
                    .port(port)
                    .cookies(user)
                    .accept("application/json")
                    .when()
                    .get("/api/v1/users/me")
                    .then()
                    .spec(problem(500, "An unexpected error occurred."))
                    .body(not(containsString("Simulated database outage")))
                    .body(not(containsString("Whitelabel")));

            // Logout does not need the database and still clears cookies during an outage.
            given()
                    .port(port)
                    .cookies(user)
                    .header("X-XSRF-TOKEN", user.getValue("XSRF-TOKEN"))
                    .when()
                    .post("/api/v1/auth/logout")
                    .then()
                    .statusCode(204);
        } finally {
            reset(users);
        }
    }

    private Cookies registerAndSignIn(String prefix) {
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 8);
        String username = prefix + "_" + suffix;
        String email = username + "@example.test";
        String password = "A secure integration password 2026!";

        Cookies csrf = given()
                .port(port)
                .when()
                .get("/api/v1/auth/csrf")
                .then()
                .statusCode(204)
                .extract()
                .detailedCookies();

        given()
                .port(port)
                .cookies(csrf)
                .header("X-XSRF-TOKEN", csrf.getValue("XSRF-TOKEN"))
                .contentType(ContentType.JSON)
                .body(Map.of(
                        "username", username,
                        "displayName", "User " + prefix,
                        "email", email,
                        "password", password))
                .when()
                .post("/api/v1/users")
                .then()
                .statusCode(201);

        Cookies auth = given()
                .port(port)
                .cookies(csrf)
                .header("X-XSRF-TOKEN", csrf.getValue("XSRF-TOKEN"))
                .contentType(ContentType.JSON)
                .body(Map.of("email", email, "password", password))
                .when()
                .post("/api/v1/auth/login")
                .then()
                .statusCode(200)
                .extract()
                .detailedCookies();

        return new Cookies(
                csrf.get("XSRF-TOKEN"),
                auth.get("AuthToken"),
                auth.get("RefreshToken"));
    }
}
