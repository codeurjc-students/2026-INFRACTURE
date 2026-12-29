package es.codeurjc.infracture.identity.api;

import static io.restassured.RestAssured.given;
import static org.hamcrest.Matchers.equalTo;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.notNullValue;

import es.codeurjc.infracture.identity.application.AccountDeletionService;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.persistence.UserRepository;
import es.codeurjc.infracture.project.application.DeletionService;
import es.codeurjc.infracture.project.persistence.ProjectRepository;
import es.codeurjc.infracture.project.persistence.ScenarioRepository;
import es.codeurjc.infracture.security.AuthenticatedUser;
import es.codeurjc.infracture.security.jwt.JwtTokenProvider;
import es.codeurjc.infracture.shared.TestDatabase;
import es.codeurjc.infracture.shared.storage.ObjectStorage;
import io.restassured.filter.cookie.CookieFilter;
import io.restassured.http.ContentType;
import io.restassured.specification.RequestSpecification;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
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
import org.springframework.test.context.bean.override.mockito.MockitoBean;

@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@TestPropertySource("classpath:admin-test.properties")
class UserFollowApiSystemTests {

    private static final String PASSWORD = "A secure follow password 2026!";
    private static final String ADMIN_EMAIL = "admin@example.com";
    private static final String ADMIN_PASSWORD = "A secure initial admin 2026!";
    private static final AtomicInteger ACCOUNTS = new AtomicInteger();

    static final TestDatabase testDatabase = TestDatabase.create();

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        testDatabase.register(registry);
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
    private DeletionService deletionService;

    @Autowired
    private AccountDeletionService accountDeletionService;

    @Autowired
    private JwtTokenProvider jwtTokenProvider;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @MockitoBean
    private ObjectStorage storage;

    @BeforeEach
    void resetData() {
        jdbcTemplate.update("DELETE FROM user_follows");
        jdbcTemplate.update("DELETE FROM project_stars");
        jdbcTemplate.update("UPDATE projects SET cover_scenario_id = NULL, cover_image_key = NULL");
        scenarioRepository.deleteAllInBatch();
        projectRepository.deleteAllInBatch();
    }

    @Test
    void followsUnfollowsRejectsSelfFollowAndEnforcesPrivacyToggle() {
        Account alice = register("Alice Author");
        Account bob = register("Bob Builder");
        Account carol = register("Carol Designer");

        // Public profile starts with 0 followers, 0 following, lists private by default, and createdAt present.
        given().port(port).get("/api/v1/public/users/" + alice.username)
                .then().statusCode(200)
                .body("followersCount", equalTo(0))
                .body("followingCount", equalTo(0))
                .body("followListsPublic", equalTo(false))
                .body("createdAt", notNullValue());

        // Auth & CSRF enforced on /api/v1/users/{username}/follow.
        given().port(port).get("/api/v1/users/" + alice.username + "/follow").then().statusCode(401);
        given().port(port).put("/api/v1/users/" + alice.username + "/follow").then().statusCode(403);
        CookieFilter visitor = new CookieFilter();
        csrf(visitor).put("/api/v1/users/" + alice.username + "/follow").then().statusCode(401);
        csrf(visitor).delete("/api/v1/users/" + alice.username + "/follow").then().statusCode(401);

        // Self-follow rejected with 409.
        csrf(alice.cookies).put("/api/v1/users/" + alice.username + "/follow").then().statusCode(409);

        // Bob and Carol follow Alice (idempotent repeat).
        csrf(bob.cookies).put("/api/v1/users/" + alice.username + "/follow")
                .then().statusCode(200)
                .body("followersCount", equalTo(1))
                .body("following", equalTo(true));
        csrf(bob.cookies).put("/api/v1/users/" + alice.username + "/follow")
                .then().statusCode(200)
                .body("followersCount", equalTo(1))
                .body("following", equalTo(true));
        csrf(carol.cookies).put("/api/v1/users/" + alice.username + "/follow")
                .then().statusCode(200)
                .body("followersCount", equalTo(2))
                .body("following", equalTo(true));
        // Bob also follows Carol so Carol's following flag differs when Bob views Alice's followers.
        csrf(bob.cookies).put("/api/v1/users/" + carol.username + "/follow").then().statusCode(200);

        given().port(port).filter(bob.cookies).get("/api/v1/users/" + alice.username + "/follow")
                .then().statusCode(200)
                .body("followersCount", equalTo(2))
                .body("following", equalTo(true));

        // Private by default: owner sees her own lists, non-owners and visitors get 403.
        given().port(port).get("/api/v1/public/users/" + alice.username + "/followers").then().statusCode(403);
        given().port(port).get("/api/v1/public/users/" + alice.username + "/following").then().statusCode(403);
        given().port(port).filter(bob.cookies).get("/api/v1/public/users/" + alice.username + "/followers")
                .then().statusCode(403);
        given().port(port).filter(alice.cookies).get("/api/v1/public/users/" + alice.username + "/followers")
                .then().statusCode(200)
                .body("content", hasSize(2))
                .body("content.username", equalTo(List.of(carol.username, bob.username)));

        // Alice enables public follow lists via PATCH /api/v1/users/me.
        csrf(alice.cookies).contentType(ContentType.JSON).body("{\"followListsPublic\":true}")
                .patch("/api/v1/users/me")
                .then().statusCode(200)
                .body("followListsPublic", equalTo(true));

        // Visitor sees public list with following=false on every row.
        given().port(port).get("/api/v1/public/users/" + alice.username + "/followers")
                .then().statusCode(200)
                .body("content.username", equalTo(List.of(carol.username, bob.username)))
                .body("content.following", equalTo(List.of(false, false)));

        // Bob sees carol with following=true and himself with following=false.
        given().port(port).filter(bob.cookies).get("/api/v1/public/users/" + alice.username + "/followers")
                .then().statusCode(200)
                .body("content.username", equalTo(List.of(carol.username, bob.username)))
                .body("content.following", equalTo(List.of(true, false)));

        // Switching back to private hides lists immediately.
        csrf(alice.cookies).contentType(ContentType.JSON).body("{\"followListsPublic\":false}")
                .patch("/api/v1/users/me")
                .then().statusCode(200)
                .body("followListsPublic", equalTo(false));
        given().port(port).filter(bob.cookies).get("/api/v1/public/users/" + alice.username + "/followers")
                .then().statusCode(403);

        // Unfollow updates count idempotently.
        csrf(bob.cookies).delete("/api/v1/users/" + alice.username + "/follow")
                .then().statusCode(200)
                .body("followersCount", equalTo(1))
                .body("following", equalTo(false));
    }

    @Test
    void filtersDiscoverByFollowedAuthorsCombinesFiltersAndHandlesDeactivationAndDeletion() {
        Account alice = register("Alice Author");
        Account bob = register("Bob Follower");
        Account carol = register("Carol Other");
        Account admin = signInAdmin();

        long aliceLab = createDrawnProject(alice, "Alpha Redis", true);
        createDrawnProject(alice, "Alpha Secret", false);
        createDrawnProject(carol, "Beta Redis", true);

        // Unauthenticated following=true returns 401.
        given().port(port).queryParam("following", true).get("/api/v1/public/projects").then().statusCode(401);

        // Following nobody returns empty page.
        given().port(port).filter(bob.cookies).queryParam("following", true).get("/api/v1/public/projects")
                .then().statusCode(200)
                .body("content", hasSize(0))
                .body("page.totalElements", equalTo(0));

        csrf(bob.cookies).put("/api/v1/users/" + alice.username + "/follow").then().statusCode(200);

        given().port(port).filter(bob.cookies)
                .queryParam("following", true)
                .queryParam("q", "Redis")
                .queryParam("blocks", "REDIS")
                .queryParam("sort", "stars")
                .get("/api/v1/public/projects")
                .then().statusCode(200)
                .body("content", hasSize(1))
                .body("content[0].id", equalTo((int) aliceLab))
                .body("page.totalElements", equalTo(1));

        // Deactivating Alice hides her from Discover following filter and Bob's following count.
        csrf(admin.cookies).post("/api/v1/admin/users/" + alice.id + "/deactivate").then().statusCode(200);
        given().port(port).filter(bob.cookies).queryParam("following", true).get("/api/v1/public/projects")
                .then().statusCode(200)
                .body("content", hasSize(0));
        given().port(port).get("/api/v1/public/users/" + bob.username)
                .then().statusCode(200)
                .body("followingCount", equalTo(0));

        // Reactivating Alice brings both back.
        csrf(admin.cookies).post("/api/v1/admin/users/" + alice.id + "/reactivate").then().statusCode(200);
        given().port(port).filter(bob.cookies).queryParam("following", true).get("/api/v1/public/projects")
                .then().statusCode(200)
                .body("content", hasSize(1));
        given().port(port).get("/api/v1/public/users/" + bob.username)
                .then().statusCode(200)
                .body("followingCount", equalTo(1));

        // Deleting Alice removes follows cleanly.
        accountDeletionService.requestAccountDeletion(alice.id);
        deletionService.completePending();
        accountDeletionService.completePending();
        given().port(port).get("/api/v1/public/users/" + bob.username)
                .then().statusCode(200)
                .body("followingCount", equalTo(0));
    }

    @Test
    void refreshesExpiredAccessTokenBeforeReadingOwnPrivateList() {
        Account alice = register("Alice Token");
        Account bob = register("Bob Follower");
        csrf(bob.cookies).put("/api/v1/users/" + alice.username + "/follow").then().statusCode(200);

        // Simulate expired/invalid access token while refresh token cookie remains valid.
        User stored = userRepository.findById(alice.id).orElseThrow();
        String refreshToken = jwtTokenProvider.generateRefreshToken(AuthenticatedUser.from(stored));
        CookieFilter expiredSession = new CookieFilter();
        // With only an invalid AuthToken on the permitAll list endpoint, server sees anonymous -> 403.
        given().port(port).cookie("AuthToken", "expired.token.value")
                .get("/api/v1/public/users/" + alice.username + "/followers")
                .then().statusCode(403);

        // Refreshing with RefreshToken yields a fresh AuthToken that opens the private list.
        csrf(expiredSession);
        String xsrf = expiredSession.getCookieStore().getCookies().stream()
                .filter(cookie -> cookie.getName().equals("XSRF-TOKEN")).findFirst().orElseThrow().getValue();
        given().port(port).filter(expiredSession)
                .cookie("RefreshToken", refreshToken)
                .header("X-XSRF-TOKEN", xsrf)
                .post("/api/v1/auth/refresh")
                .then().statusCode(200);

        given().port(port).filter(expiredSession)
                .get("/api/v1/public/users/" + alice.username + "/followers")
                .then().statusCode(200)
                .body("content.username", equalTo(List.of(bob.username)));
    }

    private Account register(String displayName) {
        int number = ACCOUNTS.incrementAndGet();
        String username = "follow_user_" + number;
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

    private Account signInAdmin() {
        CookieFilter cookies = new CookieFilter();
        csrf(cookies).contentType(ContentType.JSON).body("""
                {"email":"%s","password":"%s"}
                """.formatted(ADMIN_EMAIL, ADMIN_PASSWORD))
                .post("/api/v1/auth/login").then().statusCode(200);
        long id = given().port(port).filter(cookies).get("/api/v1/users/me")
                .then().statusCode(200).extract().jsonPath().getLong("id");
        return new Account(id, "admin", cookies);
    }

    private long createDrawnProject(Account account, String name, boolean publish) {
        long projectId = csrf(account.cookies).contentType(ContentType.JSON)
                .body("{\"name\":\"%s\",\"description\":\"Shared lab\"}".formatted(name))
                .post("/api/v1/projects").then().statusCode(201).extract().jsonPath().getLong("id");
        long scenarioId = csrf(account.cookies).contentType(ContentType.JSON)
                .body("{\"name\":\"Main\"}")
                .post("/api/v1/projects/" + projectId + "/scenarios")
                .then().statusCode(201).extract().jsonPath().getLong("id");
        csrf(account.cookies).contentType(ContentType.JSON).body("""
                {
                  "revision": 1,
                  "components": [{
                    "key": "%s",
                    "templateKey": "redis",
                    "name": "Cache",
                    "position": {"x": 120, "y": 120},
                    "profile": "DEFAULT",
                    "parameters": {}
                  }],
                  "connections": [],
                  "workload": null
                }
                """.formatted(UUID.randomUUID()))
                .put("/api/v1/projects/" + projectId + "/scenarios/" + scenarioId + "/graph")
                .then().statusCode(200);
        if (publish) {
            csrf(account.cookies).contentType(ContentType.JSON)
                    .body("{\"visibility\":\"PUBLIC\"}")
                    .put("/api/v1/projects/" + projectId + "/visibility")
                    .then().statusCode(200);
        }
        return projectId;
    }

    private RequestSpecification csrf(CookieFilter cookies) {
        given().port(port).filter(cookies).get("/api/v1/auth/csrf").then().statusCode(204);
        String token = cookies.getCookieStore().getCookies().stream()
                .filter(cookie -> cookie.getName().equals("XSRF-TOKEN")).findFirst().orElseThrow().getValue();
        return given().port(port).filter(cookies).header("X-XSRF-TOKEN", token);
    }

    private record Account(long id, String username, CookieFilter cookies) {
    }
}
