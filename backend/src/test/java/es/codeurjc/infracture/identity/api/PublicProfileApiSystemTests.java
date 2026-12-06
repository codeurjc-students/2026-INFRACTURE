package es.codeurjc.infracture.identity.api;

import static es.codeurjc.infracture.shared.api.ProblemResponses.problem;
import static io.restassured.RestAssured.given;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.anyOf;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.emptyOrNullString;
import static org.hamcrest.Matchers.equalTo;
import static org.hamcrest.Matchers.hasKey;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.matchesPattern;
import static org.hamcrest.Matchers.not;
import static org.hamcrest.Matchers.nullValue;

import es.codeurjc.infracture.identity.TestImages;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.persistence.UserRepository;
import es.codeurjc.infracture.project.persistence.ProjectRepository;
import es.codeurjc.infracture.project.persistence.ScenarioRepository;
import io.restassured.filter.cookie.CookieFilter;
import io.restassured.http.ContentType;
import io.restassured.response.Response;
import io.restassured.specification.RequestSpecification;
import java.awt.image.BufferedImage;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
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
class PublicProfileApiSystemTests {

    private static final String PASSWORD = "A secure integration password 2026!";
    private static final AtomicInteger ACCOUNTS = new AtomicInteger();

    @Container
    @ServiceConnection
    static final PostgreSQLContainer postgres = new PostgreSQLContainer("postgres:18.7-alpine");

    @Container
    static final GenericContainer<?> rustfs = new GenericContainer<>("rustfs/rustfs:1.0.6")
            .withEnv("RUSTFS_ACCESS_KEY", "public-profile-test")
            .withEnv("RUSTFS_SECRET_KEY", "public-profile-test-secret")
            .withExposedPorts(9000)
            .waitingFor(Wait.forHttp("/health").forPort(9000));

    @DynamicPropertySource
    static void storage(DynamicPropertyRegistry registry) {
        registry.add("infracture.storage.endpoint",
                () -> "http://%s:%d".formatted(rustfs.getHost(), rustfs.getMappedPort(9000)));
        registry.add("infracture.storage.access-key", () -> "public-profile-test");
        registry.add("infracture.storage.secret-key", () -> "public-profile-test-secret");
    }

    @LocalServerPort
    private int port;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private ProjectRepository projectRepository;

    @Autowired
    private ScenarioRepository scenarioRepository;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @BeforeEach
    void clearProjects() {
        jdbcTemplate.update("UPDATE projects SET cover_scenario_id = NULL, cover_image_key = NULL");
        scenarioRepository.deleteAllInBatch();
        projectRepository.deleteAllInBatch();
    }

    @Test
    void exposesActiveProfileAvatarAndPublishedProjectsWithoutPrivateData() {
        Account alice = register("Alice Author");
        Account bob = register("Bob Author");

        // Before avatar upload, profile exposes null avatarUrl and public avatar returns 404.
        given().port(port).get("/api/v1/public/users/" + alice.username.toUpperCase())
                .then().statusCode(200)
                .body("username", equalTo(alice.username))
                .body("displayName", equalTo("Alice Author"))
                .body("avatarUrl", nullValue())
                .body("$", not(hasKey("email")))
                .body("$", not(hasKey("role")))
                .body("$", not(hasKey("active")))
                .body("$", not(hasKey("avatarKey")))
                .body("$", not(hasKey("id")));
        given().port(port).get("/api/v1/public/users/" + alice.username + "/avatar")
                .then().spec(problem(404, "Avatar not found"));

        // Upload avatar and verify public avatar read with no-cache header.
        csrf(alice.cookies)
                .multiPart("file", "avatar.png", TestImages.png(256, 256), "image/png")
                .put("/api/v1/users/me/avatar")
                .then().statusCode(200);

        String avatarUrl = given().port(port).get("/api/v1/public/users/" + alice.username)
                .then().statusCode(200)
                .body("avatarUrl",
                        matchesPattern("/api/v1/public/users/" + alice.username + "/avatar\\?v=[0-9a-f-]{36}"))
                .extract().path("avatarUrl");

        Response avatarResponse = given().port(port).urlEncodingEnabled(false).get(avatarUrl);
        avatarResponse.then().statusCode(200)
                .contentType("image/png")
                .header("Cache-Control", containsString("no-cache"));
        BufferedImage decoded = TestImages.decode(avatarResponse.asByteArray());
        assertThat(decoded.getWidth()).isEqualTo(256);
        assertThat(decoded.getHeight()).isEqualTo(256);

        // Publish 11 projects for Alice, 1 private project for Alice, and 1 public project for Bob.
        for (int index = 1; index <= 10; index++) {
            long id = createProject(alice, "Alice lab " + String.format("%02d", index), "Public architecture");
            publishProject(alice, id);
        }
        long specialId = createProject(alice, "Alpha cache", "Uses 100%_literal Redis");
        publishProject(alice, specialId);
        createProject(alice, "Alice private", "Secret 100%_literal Redis");
        long bobPublicId = createProject(bob, "Bob public", "Other author");
        publishProject(bob, bobPublicId);

        given().port(port).queryParam("author", alice.username).get("/api/v1/public/projects")
                .then().statusCode(200)
                .body("content", hasSize(10))
                .body("content[0].name", equalTo("Alpha cache"))
                .body("page.totalElements", equalTo(11))
                .body("page.totalPages", equalTo(2))
                .body("content[0].author", not(hasKey("email")))
                .body("content[0]", not(hasKey("executions")))
                .body("content[0]", not(hasKey("history")));

        given().port(port).queryParam("author", alice.username).queryParam("page", 1).get("/api/v1/public/projects")
                .then().statusCode(200)
                .body("content.name", equalTo(List.of("Alice lab 01")));

        given().port(port).queryParam("author", alice.username).queryParam("sort", "name")
                .get("/api/v1/public/projects")
                .then().statusCode(200)
                .body("content[0].name", equalTo("Alice lab 01"))
                .body("content[9].name", equalTo("Alice lab 10"));

        given().port(port).queryParam("author", alice.username).queryParam("q", "100%_literal")
                .get("/api/v1/public/projects")
                .then().statusCode(200)
                .body("content.name", equalTo(List.of("Alpha cache")));

        given().port(port).queryParam("author", alice.username).queryParam("size", 101).get("/api/v1/public/projects")
                .then().spec(problem(400, not(emptyOrNullString())));
        given().port(port).queryParam("author", alice.username).queryParam("sort", "oldest")
                .get("/api/v1/public/projects")
                .then().spec(problem(400, not(emptyOrNullString())));

        // Removing avatar immediately hides the public avatar endpoint.
        csrf(alice.cookies).delete("/api/v1/users/me/avatar").then().statusCode(200);
        given().port(port).get("/api/v1/public/users/" + alice.username)
                .then().statusCode(200).body("avatarUrl", nullValue());
        given().port(port).urlEncodingEnabled(false).get(avatarUrl).then().spec(problem(404, "Avatar not found"));
    }

    @Test
    void hidesProfileAvatarAndProjectsWhenAccountIsDeactivatedAndRestoresOnReactivation() {
        Account alice = register("Deactivated Author");
        csrf(alice.cookies)
                .multiPart("file", "avatar.png", TestImages.png(200, 200), "image/png")
                .put("/api/v1/users/me/avatar")
                .then().statusCode(200);
        long publicId = createProject(alice, "Visible lab", "Published");
        publishProject(alice, publicId);
        createProject(alice, "Private lab", "Hidden");

        String avatarUrl = given().port(port).get("/api/v1/public/users/" + alice.username)
                .then().statusCode(200).extract().path("avatarUrl");

        User stored = userRepository.findById(alice.id).orElseThrow();
        stored.setActive(false);
        userRepository.saveAndFlush(stored);

        given().port(port).get("/api/v1/public/users/" + alice.username)
                .then().spec(problem(404, "User not found"));
        given().port(port).urlEncodingEnabled(false).get(avatarUrl)
                .then().spec(problem(404, "User not found"));
        given().port(port).queryParam("author", alice.username).get("/api/v1/public/projects")
                .then().statusCode(200).body("content", hasSize(0));

        stored.setActive(true);
        userRepository.saveAndFlush(stored);

        given().port(port).get("/api/v1/public/users/" + alice.username)
                .then().statusCode(200).body("displayName", equalTo("Deactivated Author"));
        given().port(port).urlEncodingEnabled(false).get(avatarUrl)
                .then().statusCode(200).contentType("image/png");
        given().port(port).queryParam("author", alice.username).get("/api/v1/public/projects")
                .then().statusCode(200).body("content.name", equalTo(List.of("Visible lab")));
    }

    @Test
    void keepsPrivateEndpointsProtectedAndRejectsArbitraryPathsOrWrites() {
        Account alice = register("Protected Author");
        long publicId = createProject(alice, "Public lab", "Published");
        long scenarioId = csrf(alice.cookies).contentType(ContentType.JSON)
                .body("{\"name\":\"Main scenario\"}")
                .post("/api/v1/projects/" + publicId + "/scenarios")
                .then().statusCode(201).extract().jsonPath().getLong("id");
        publishProject(alice, publicId);

        given().port(port).get("/api/v1/users/me").then().statusCode(401);
        given().port(port).get("/api/v1/users/me/avatar").then().statusCode(401);
        given().port(port).get("/api/v1/projects/" + publicId).then().statusCode(401);
        given().port(port).get("/api/v1/projects/" + publicId + "/scenarios/" + scenarioId + "/executions/current")
                .then().statusCode(401);
        given().port(port).get("/api/v1/public/users/unknown_user")
                .then().spec(problem(404, "User not found"));
        given().port(port).get("/api/v1/public/users/" + alice.username + "/avatar/arbitrary-object")
                .then().statusCode(401);
        given().port(port).contentType(ContentType.JSON).body("{\"displayName\":\"Hacked\"}")
                .patch("/api/v1/public/users/" + alice.username)
                .then().statusCode(anyOf(equalTo(401), equalTo(403)));
        csrf(alice.cookies).contentType(ContentType.JSON).body("{\"displayName\":\"Hacked\"}")
                .patch("/api/v1/public/users/" + alice.username)
                .then().statusCode(405);
    }

    private Account register(String displayName) {
        int number = ACCOUNTS.incrementAndGet();
        String username = "pub_user_" + number;
        String email = username + "@example.com";
        CookieFilter cookies = new CookieFilter();

        long id = csrf(cookies).contentType(ContentType.JSON).body("""
                {"username":"%s","displayName":"%s","email":"%s","password":"%s"}
                """.formatted(username, displayName, email, PASSWORD))
                .post("/api/v1/users").then().statusCode(201).extract().jsonPath().getLong("id");

        csrf(cookies).contentType(ContentType.JSON).body("""
                {"email":"%s","password":"%s"}
                """.formatted(email, PASSWORD))
                .post("/api/v1/auth/login").then().statusCode(200);

        return new Account(id, username, cookies);
    }

    private long createProject(Account account, String name, String description) {
        return csrf(account.cookies).contentType(ContentType.JSON)
                .body("{\"name\":\"%s\",\"description\":\"%s\"}".formatted(name, description))
                .post("/api/v1/projects").then().statusCode(201).extract().jsonPath().getLong("id");
    }

    private void publishProject(Account account, long projectId) {
        csrf(account.cookies).contentType(ContentType.JSON)
                .body("{\"visibility\":\"PUBLIC\"}")
                .put("/api/v1/projects/" + projectId + "/visibility").then().statusCode(200);
    }

    private RequestSpecification csrf(CookieFilter cookies) {
        given().port(port).filter(cookies).get("/api/v1/auth/csrf").then().statusCode(204);
        String token = cookies.getCookieStore().getCookies().stream()
                .filter(cookie -> cookie.getName().equals("XSRF-TOKEN"))
                .findFirst().orElseThrow().getValue();
        return given().port(port).filter(cookies).header("X-XSRF-TOKEN", token);
    }

    private record Account(long id, String username, CookieFilter cookies) {
    }
}
