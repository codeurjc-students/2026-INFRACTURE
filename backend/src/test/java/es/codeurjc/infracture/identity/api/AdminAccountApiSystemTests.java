package es.codeurjc.infracture.identity.api;

import static es.codeurjc.infracture.shared.api.ProblemResponses.problem;
import static io.restassured.RestAssured.given;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.equalTo;
import static org.hamcrest.Matchers.greaterThanOrEqualTo;
import static org.hamcrest.Matchers.hasItem;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.not;
import static org.hamcrest.Matchers.nullValue;
import static org.hamcrest.Matchers.startsWith;

import es.codeurjc.infracture.identity.TestImages;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.identity.persistence.UserRepository;
import es.codeurjc.infracture.shared.TestDatabase;
import es.codeurjc.infracture.shared.storage.ObjectStorage;
import io.restassured.filter.cookie.CookieFilter;
import io.restassured.http.ContentType;
import io.restassured.specification.RequestSpecification;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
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

@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@TestPropertySource("classpath:admin-test.properties")
@Testcontainers
class AdminAccountApiSystemTests {

    private static final String ADMIN_EMAIL = "admin@example.com";
    private static final String ADMIN_PASSWORD = "A secure initial admin 2026!";
    private static final String USER_PASSWORD = "A secure integration password 2026!";
    private static final AtomicInteger ACCOUNTS = new AtomicInteger();

    static final TestDatabase testDatabase = TestDatabase.create();

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        testDatabase.register(registry);
    }

    @Container
    static final GenericContainer<?> rustfs = new GenericContainer<>("rustfs/rustfs:1.0.6")
            .withEnv("RUSTFS_ACCESS_KEY", "admin-test")
            .withEnv("RUSTFS_SECRET_KEY", "admin-test-secret")
            .withExposedPorts(9000)
            .waitingFor(Wait.forHttp("/health").forPort(9000));

    @DynamicPropertySource
    static void storage(DynamicPropertyRegistry registry) {
        registry.add("infracture.storage.endpoint",
                () -> "http://%s:%d".formatted(rustfs.getHost(), rustfs.getMappedPort(9000)));
        registry.add("infracture.storage.access-key", () -> "admin-test");
        registry.add("infracture.storage.secret-key", () -> "admin-test-secret");
    }

    @LocalServerPort
    private int port;

    @Autowired
    private UserRepository repository;

    @Autowired
    private ObjectStorage storage;

    @Test
    void rejectsVisitorsAndOrdinaryUsersFromAllAdminAccountEndpoints() {
        Account ordinary = register("Ordinary User");

        // Visitor -> 401
        given().port(port).get("/api/v1/admin/users").then().statusCode(401);
        given().port(port).get("/api/v1/admin/users/" + ordinary.id).then().statusCode(401);

        // Ordinary user -> 403
        given().port(port).filter(ordinary.cookies).get("/api/v1/admin/users")
                .then().spec(problem(403, "You do not have permission to perform this action."));
        given().port(port).filter(ordinary.cookies).get("/api/v1/admin/users/" + ordinary.id)
                .then().spec(problem(403, "You do not have permission to perform this action."));
        write(ordinary.cookies).body("""
                {"displayName":"Hijacked"}
                """).patch("/api/v1/admin/users/" + ordinary.id)
                .then().spec(problem(403, "You do not have permission to perform this action."));
        csrf(ordinary.cookies).delete("/api/v1/admin/users/" + ordinary.id + "/avatar")
                .then().spec(problem(403, "You do not have permission to perform this action."));
        given().port(port).filter(ordinary.cookies).get("/api/v1/admin/users/" + ordinary.id + "/avatar")
                .then().spec(problem(403, "You do not have permission to perform this action."));
        csrf(ordinary.cookies).post("/api/v1/admin/users/" + ordinary.id + "/deactivate")
                .then().spec(problem(403, "You do not have permission to perform this action."));
        csrf(ordinary.cookies).post("/api/v1/admin/users/" + ordinary.id + "/reactivate")
                .then().spec(problem(403, "You do not have permission to perform this action."));
    }

    @Test
    void adminListsFiltersOrdersAndPaginatesMoreThanTenAccounts() {
        CookieFilter admin = login(ADMIN_EMAIL, ADMIN_PASSWORD);
        for (int i = 0; i < 11; i++) {
            register("Listed Member");
        }

        given().port(port).filter(admin).get("/api/v1/admin/users")
                .then().statusCode(200)
                .body("content", hasSize(10))
                .body("page.size", equalTo(10))
                .body("page.number", equalTo(0))
                .body("page.totalElements", greaterThanOrEqualTo(12))
                .body("content[0].encodedPassword", nullValue())
                .body("content[0].tokenVersion", nullValue())
                .body("content[0].avatarKey", nullValue());

        given().port(port).filter(admin).queryParam("page", 1).queryParam("size", 10)
                .get("/api/v1/admin/users")
                .then().statusCode(200)
                .body("page.number", equalTo(1))
                .body("content.size()", greaterThanOrEqualTo(2));

        given().port(port).filter(admin).queryParam("role", "ADMIN")
                .get("/api/v1/admin/users")
                .then().statusCode(200)
                .body("content", hasSize(1))
                .body("content[0].role", equalTo("ADMIN"))
                .body("content[0].email", equalTo(ADMIN_EMAIL));

        given().port(port).filter(admin).queryParam("q", "admin@example.com").queryParam("sort", "username")
                .get("/api/v1/admin/users")
                .then().statusCode(200)
                .body("content", hasSize(1))
                .body("content[0].username", equalTo("infracture_admin"));

        // LIKE wildcards in q are treated literally, not as wildcards matching all rows.
        given().port(port).filter(admin).queryParam("q", "%")
                .get("/api/v1/admin/users")
                .then().statusCode(200)
                .body("content", hasSize(0));

        given().port(port).filter(admin).queryParam("active", true).queryParam("sort", "name")
                .get("/api/v1/admin/users")
                .then().statusCode(200)
                .body("content", hasSize(10));

        given().port(port).filter(admin).queryParam("active", false)
                .get("/api/v1/admin/users")
                .then().statusCode(200)
                .body("content", hasSize(0));

        given().port(port).filter(admin).queryParam("sort", "bogus")
                .get("/api/v1/admin/users")
                .then().spec(problem(400, "Invalid sort option: bogus"));
        given().port(port).filter(admin).queryParam("role", "BOGUS")
                .get("/api/v1/admin/users")
                .then().statusCode(400);
        given().port(port).filter(admin).queryParam("active", "maybe")
                .get("/api/v1/admin/users")
                .then().statusCode(400);
    }

    @Test
    void adminEditsDisplayNameAndRemovesAvatarWithRealCleanupWithoutAlteringOtherFields() {
        CookieFilter admin = login(ADMIN_EMAIL, ADMIN_PASSWORD);
        Account target = register("Original Name");
        Account untouched = register("Untouched Person");

        csrf(target.cookies).multiPart("file", "avatar", TestImages.png(200, 200), "image/png")
                .put("/api/v1/users/me/avatar").then().statusCode(200);
        String avatarKey = repository.findById(target.id).orElseThrow().getAvatarKey();
        assertThat(avatarKey).isNotNull();
        assertThat(storage.get(avatarKey)).isPresent();

        String adminAvatarUrl = given().port(port).filter(admin)
                .get("/api/v1/admin/users/" + target.id)
                .then().statusCode(200)
                .body("avatarUrl", startsWith("/api/v1/admin/users/" + target.id + "/avatar?v="))
                .extract().path("avatarUrl");

        given().port(port).filter(admin).get(adminAvatarUrl)
                .then().statusCode(200).contentType("image/png");

        // Admin edits display name only.
        write(admin).body("""
                {"displayName":"  Moderated Name  "}
                """).patch("/api/v1/admin/users/" + target.id)
                .then().statusCode(200)
                .body("displayName", equalTo("Moderated Name"))
                .body("username", equalTo(target.username))
                .body("email", equalTo(target.email))
                .body("role", equalTo("USER"))
                .body("active", equalTo(true))
                .body("encodedPassword", nullValue())
                .body("tokenVersion", nullValue());

        // Owner session remains valid and reflects the updated display name.
        given().port(port).filter(target.cookies).get("/api/v1/users/me")
                .then().statusCode(200).body("displayName", equalTo("Moderated Name"));

        // Admin removes avatar and object is deleted from storage.
        csrf(admin).delete("/api/v1/admin/users/" + target.id + "/avatar")
                .then().statusCode(200)
                .body("avatarUrl", nullValue());

        assertThat(repository.findById(target.id).orElseThrow().getAvatarKey()).isNull();
        assertThat(storage.get(avatarKey)).isEmpty();
        given().port(port).filter(admin).get("/api/v1/admin/users/" + target.id + "/avatar")
                .then().statusCode(404);
        given().port(port).filter(target.cookies).get("/api/v1/users/me/avatar")
                .then().statusCode(404);

        // Idempotent second removal succeeds cleanly.
        csrf(admin).delete("/api/v1/admin/users/" + target.id + "/avatar")
                .then().statusCode(200)
                .body("avatarUrl", nullValue());

        // Other account is untouched.
        User other = repository.findById(untouched.id).orElseThrow();
        assertThat(other.getDisplayName()).isEqualTo("Untouched Person");
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "{\"displayName\":\"Alice\",\"email\":\"hijack@example.com\"}",
            "{\"displayName\":\"Alice\",\"password\":\"Another secure password 2027!\"}",
            "{\"displayName\":\"Alice\",\"encodedPassword\":\"hash\"}",
            "{\"displayName\":\"Alice\",\"username\":\"renamed_user\"}",
            "{\"displayName\":\"Alice\",\"role\":\"ADMIN\"}",
            "{\"displayName\":\"Alice\",\"active\":false}",
            "{\"displayName\":\"Alice\",\"tokenVersion\":99}",
            "{\"displayName\":\"Alice\",\"id\":999}",
            "{\"displayName\":null}",
            "{\"displayName\":\"   \"}",
            "{\"displayName\":\"User 123\"}",
            "{\"displayName\":\"This Display Name Exceeds Thirty Characters\"}",
            "{}"
    })
    void rejectsForbiddenFieldsAndEmptyPayloadOnOrdinaryAndAdminAccounts(String payload) {
        CookieFilter admin = login(ADMIN_EMAIL, ADMIN_PASSWORD);
        Account target = register("Protected User");
        User adminEntity = repository.findByEmailIgnoreCase(ADMIN_EMAIL).orElseThrow();

        write(admin).body(payload).patch("/api/v1/admin/users/" + target.id)
                .then().statusCode(400);
        User reloadedTarget = repository.findById(target.id).orElseThrow();
        assertThat(reloadedTarget.getDisplayName()).isEqualTo("Protected User");
        assertThat(reloadedTarget.getRole()).isEqualTo(UserRole.USER);
        assertThat(reloadedTarget.isActive()).isTrue();
        assertThat(reloadedTarget.getEmail()).isEqualTo(target.email);
        assertThat(reloadedTarget.getUsername()).isEqualTo(target.username);

        write(admin).body(payload).patch("/api/v1/admin/users/" + adminEntity.getId())
                .then().statusCode(400);
        User reloadedAdmin = repository.findById(adminEntity.getId()).orElseThrow();
        assertThat(reloadedAdmin.getRole()).isEqualTo(UserRole.ADMIN);
        assertThat(reloadedAdmin.isActive()).isTrue();
    }

    @Test
    void allowsSoleAdminOwnDisplayNameAndAvatarManagementWhileKeepingAdminRole() {
        CookieFilter admin = login(ADMIN_EMAIL, ADMIN_PASSWORD);
        User adminEntity = repository.findByEmailIgnoreCase(ADMIN_EMAIL).orElseThrow();
        String originalName = adminEntity.getDisplayName();

        try {
            csrf(admin).multiPart("file", "avatar", TestImages.png(200, 200), "image/png")
                    .put("/api/v1/users/me/avatar").then().statusCode(200);

            write(admin).body("""
                    {"displayName":"Sole Admin Updated"}
                    """).patch("/api/v1/admin/users/" + adminEntity.getId())
                    .then().statusCode(200)
                    .body("displayName", equalTo("Sole Admin Updated"))
                    .body("role", equalTo("ADMIN"))
                    .body("active", equalTo(true));

            csrf(admin).delete("/api/v1/admin/users/" + adminEntity.getId() + "/avatar")
                    .then().statusCode(200)
                    .body("avatarUrl", nullValue())
                    .body("role", equalTo("ADMIN"))
                    .body("active", equalTo(true));
        } finally {
            write(admin).body("{\"displayName\":\"" + originalName + "\"}")
                    .patch("/api/v1/admin/users/" + adminEntity.getId()).then().statusCode(200);
        }
    }

    @Test
    void returnsNotFoundForUnknownAccountId() {
        CookieFilter admin = login(ADMIN_EMAIL, ADMIN_PASSWORD);

        given().port(port).filter(admin).get("/api/v1/admin/users/999999")
                .then().spec(problem(404, "User not found"));
        write(admin).body("""
                {"displayName":"Ghost"}
                """).patch("/api/v1/admin/users/999999")
                .then().spec(problem(404, "User not found"));
        csrf(admin).delete("/api/v1/admin/users/999999/avatar")
                .then().spec(problem(404, "User not found"));
        given().port(port).filter(admin).get("/api/v1/admin/users/999999/avatar")
                .then().spec(problem(404, "User not found"));
        csrf(admin).post("/api/v1/admin/users/999999/deactivate")
                .then().spec(problem(404, "User not found"));
        csrf(admin).post("/api/v1/admin/users/999999/reactivate")
                .then().spec(problem(404, "User not found"));
    }

    @Test
    void rejectsDeactivatingSoleAdministratorByPolicyAndKeepsAccountAndSessionIntact() {
        CookieFilter admin = login(ADMIN_EMAIL, ADMIN_PASSWORD);
        User adminEntity = repository.findByEmailIgnoreCase(ADMIN_EMAIL).orElseThrow();
        int initialTokenVersion = adminEntity.getTokenVersion();

        csrf(admin).post("/api/v1/admin/users/" + adminEntity.getId() + "/deactivate")
                .then().spec(problem(409, "The administrator cannot be deactivated or deleted"));

        User reloaded = repository.findById(adminEntity.getId()).orElseThrow();
        assertThat(reloaded.isActive()).isTrue();
        assertThat(reloaded.getTokenVersion()).isEqualTo(initialTokenVersion);
        given().port(port).filter(admin).get("/api/v1/users/me")
                .then().statusCode(200)
                .body("role", equalTo("ADMIN"))
                .body("active", equalTo(true));
    }

    @Test
    void deactivatesAccountRevokesSessionsHidesPublicSurfaceAndReactivatesWithoutTokenRevival() {
        CookieFilter admin = login(ADMIN_EMAIL, ADMIN_PASSWORD);
        Account target = register("Published Author");

        csrf(target.cookies).multiPart("file", "avatar", TestImages.png(200, 200), "image/png")
                .put("/api/v1/users/me/avatar").then().statusCode(200);
        long publicProjectId = write(target.cookies).body("""
                {"name":"Public Lab","description":"Visible before deactivation"}
                """).post("/api/v1/projects").then().statusCode(201).extract().jsonPath().getLong("id");
        long publicScenarioId = write(target.cookies).body("""
                {"name":"Main Scenario","description":"Graph inside public project"}
                """).post("/api/v1/projects/" + publicProjectId + "/scenarios").then().statusCode(201)
                .extract().jsonPath().getLong("id");
        write(target.cookies).body("""
                {
                  "revision": 1,
                  "components": [{
                    "key": "3f0c8a1e-5b7d-4c2a-9f1e-2d6b8a4c7e10",
                    "templateKey": "http-service",
                    "name": "orders-api",
                    "position": {"x": 120, "y": 80},
                    "profile": "STATELESS",
                    "parameters": {"responseDelayMs": 0}
                  }],
                  "connections": []
                }
                """).put("/api/v1/projects/" + publicProjectId + "/scenarios/" + publicScenarioId + "/graph")
                .then().statusCode(200);
        write(target.cookies).body("""
                {"visibility":"PUBLIC"}
                """).put("/api/v1/projects/" + publicProjectId + "/visibility").then().statusCode(200);

        long privateProjectId = write(target.cookies).body("""
                {"name":"Private Draft","description":"Must stay private"}
                """).post("/api/v1/projects").then().statusCode(201).extract().jsonPath().getLong("id");

        // Save a copy of the pre-deactivation cookies to prove they never revive after reactivation.
        String oldCookieHeader = cookieHeader(target.cookies);

        given().port(port).get("/api/v1/public/users/" + target.username).then().statusCode(200);
        given().port(port).get("/api/v1/public/users/" + target.username + "/avatar").then().statusCode(200);
        given().port(port).get("/api/v1/public/projects/" + publicProjectId).then().statusCode(200);
        given().port(port).get("/api/v1/public/projects/" + publicProjectId + "/cover").then().statusCode(200);
        given().port(port)
                .get("/api/v1/public/projects/" + publicProjectId + "/scenarios/" + publicScenarioId + "/graph")
                .then().statusCode(200);

        csrf(admin).post("/api/v1/admin/users/" + target.id + "/deactivate")
                .then().statusCode(200)
                .body("id", equalTo(target.id.intValue()))
                .body("active", equalTo(false))
                .body("activeExecution", nullValue());

        int versionAfterDeactivation = repository.findById(target.id).orElseThrow().getTokenVersion();
        assertThat(versionAfterDeactivation).isEqualTo(1);

        csrf(admin).post("/api/v1/admin/users/" + target.id + "/deactivate")
                .then().statusCode(200)
                .body("active", equalTo(false))
                .body("activeExecution", nullValue());
        assertThat(repository.findById(target.id).orElseThrow().getTokenVersion()).isEqualTo(1);

        CookieFilter failedLogin = new CookieFilter();
        write(failedLogin).body("""
                {"email":"%s","password":"%s"}
                """.formatted(target.email, USER_PASSWORD))
                .post("/api/v1/auth/login").then().statusCode(401);

        given().port(port).header("Cookie", oldCookieHeader).get("/api/v1/users/me").then().statusCode(401);
        given().port(port).header("Cookie", oldCookieHeader).get("/api/v1/projects").then().statusCode(401);
        given().port(port).header("Cookie", oldCookieHeader).get("/api/v1/executions").then().statusCode(401);
        given().port(port).filter(target.cookies).get("/api/v1/auth/csrf").then().statusCode(204);
        String csrfForRefresh = target.cookies.getCookieStore().getCookies().stream()
                .filter(cookie -> cookie.getName().equals("XSRF-TOKEN")).findFirst().orElseThrow().getValue();
        given().port(port).header("Cookie", oldCookieHeader + "; XSRF-TOKEN=" + csrfForRefresh)
                .header("X-XSRF-TOKEN", csrfForRefresh)
                .post("/api/v1/auth/refresh").then().statusCode(401);

        given().port(port).get("/api/v1/public/users/" + target.username).then().statusCode(404);
        given().port(port).get("/api/v1/public/users/" + target.username + "/avatar").then().statusCode(404);
        given().port(port).queryParam("author", target.username).get("/api/v1/public/projects")
                .then().statusCode(200).body("content", hasSize(0));
        given().port(port).queryParam("q", "Public Lab").get("/api/v1/public/projects")
                .then().statusCode(200).body("content.id", not(hasItem((int) publicProjectId)));
        given().port(port).get("/api/v1/public/projects/" + publicProjectId).then().statusCode(404);
        given().port(port).get("/api/v1/public/projects/" + publicProjectId + "/cover").then().statusCode(404);
        given().port(port).get("/api/v1/public/projects/" + publicProjectId + "/scenarios").then().statusCode(404);
        given().port(port).get("/api/v1/public/projects/" + publicProjectId + "/scenarios/" + publicScenarioId)
                .then().statusCode(404);
        given().port(port)
                .get("/api/v1/public/projects/" + publicProjectId + "/scenarios/" + publicScenarioId + "/graph")
                .then().statusCode(404);

        write(admin).body("""
                {"displayName":"Inactive Moderated"}
                """).patch("/api/v1/admin/users/" + target.id)
                .then().statusCode(200)
                .body("displayName", equalTo("Inactive Moderated"))
                .body("active", equalTo(false));

        csrf(admin).post("/api/v1/admin/users/" + target.id + "/reactivate")
                .then().statusCode(200)
                .body("active", equalTo(true))
                .body("activeExecution", nullValue());

        given().port(port).header("Cookie", oldCookieHeader).get("/api/v1/users/me").then().statusCode(401);
        given().port(port).header("Cookie", oldCookieHeader + "; XSRF-TOKEN=" + csrfForRefresh)
                .header("X-XSRF-TOKEN", csrfForRefresh)
                .post("/api/v1/auth/refresh").then().statusCode(401);

        CookieFilter freshSession = login(target.email, USER_PASSWORD);
        given().port(port).filter(freshSession).get("/api/v1/users/me")
                .then().statusCode(200)
                .body("displayName", equalTo("Inactive Moderated"))
                .body("active", equalTo(true));
        given().port(port).filter(freshSession).get("/api/v1/projects/" + publicProjectId)
                .then().statusCode(200).body("visibility", equalTo("PUBLIC"));
        given().port(port).filter(freshSession).get("/api/v1/projects/" + privateProjectId)
                .then().statusCode(200).body("visibility", equalTo("PRIVATE"));

        given().port(port).get("/api/v1/public/users/" + target.username).then().statusCode(200);
        given().port(port).get("/api/v1/public/users/" + target.username + "/avatar").then().statusCode(200);
        given().port(port).get("/api/v1/public/projects/" + publicProjectId).then().statusCode(200);
        given().port(port).get("/api/v1/public/projects/" + publicProjectId + "/cover").then().statusCode(200);
        given().port(port)
                .get("/api/v1/public/projects/" + publicProjectId + "/scenarios/" + publicScenarioId + "/graph")
                .then().statusCode(200);
        given().port(port).get("/api/v1/public/projects/" + privateProjectId).then().statusCode(404);
    }

    private static String cookieHeader(CookieFilter filter) {
        return filter.getCookieStore().getCookies().stream()
                .map(cookie -> cookie.getName() + "=" + cookie.getValue())
                .reduce((a, b) -> a + "; " + b)
                .orElse("");
    }

    private Account register(String displayName) {
        int n = ACCOUNTS.incrementAndGet();
        String username = "admtest_" + n;
        String email = username + "@example.com";
        CookieFilter cookies = new CookieFilter();
        Long id = csrf(cookies).contentType(ContentType.JSON).body("""
                {"username":"%s","displayName":"%s","email":"%s","password":"%s"}
                """.formatted(username, displayName, email, USER_PASSWORD))
                .post("/api/v1/users").then().statusCode(201).extract().jsonPath().getLong("id");
        csrf(cookies).contentType(ContentType.JSON).body("""
                {"email":"%s","password":"%s"}
                """.formatted(email, USER_PASSWORD))
                .post("/api/v1/auth/login").then().statusCode(200);
        return new Account(id, username, email, cookies);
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

    private record Account(Long id, String username, String email, CookieFilter cookies) {
    }
}
