package es.codeurjc.infracture.project.api;

import static io.restassured.RestAssured.given;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.equalTo;
import static org.hamcrest.Matchers.hasSize;

import es.codeurjc.infracture.identity.application.AccountDeletionService;
import es.codeurjc.infracture.identity.persistence.UserRepository;
import es.codeurjc.infracture.project.application.DeletionService;
import es.codeurjc.infracture.project.persistence.ProjectRepository;
import es.codeurjc.infracture.project.persistence.ScenarioRepository;
import es.codeurjc.infracture.shared.TestDatabase;
import es.codeurjc.infracture.shared.storage.ObjectStorage;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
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
import org.springframework.test.context.bean.override.mockito.MockitoBean;

@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@TestPropertySource("classpath:admin-test.properties")
class ProjectStarApiSystemTests {

    private static final String ADMIN_EMAIL = "admin@example.com";
    private static final String ADMIN_PASSWORD = "A secure initial admin 2026!";

    static final TestDatabase testDatabase = TestDatabase.create();

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        testDatabase.register(registry);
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
    private DeletionService deletionService;

    @Autowired
    private AccountDeletionService accountDeletionService;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private Clock clock;

    @MockitoBean
    private ObjectStorage storage;

    @BeforeEach
    void resetProjects() {
        jdbcTemplate.update("DELETE FROM project_stars");
        jdbcTemplate.update("UPDATE projects SET cover_scenario_id = NULL, cover_image_key = NULL");
        scenarioRepository.deleteAllInBatch();
        projectRepository.deleteAllInBatch();
    }

    @Test
    void starsRepeatsReadsAndRemovesStarWithPermissionsAndUnauthenticatedChecks() {
        ApiSession alice = ApiSession.signUp(port);
        ApiSession bob = ApiSession.signUp(port);
        long publicId = createDrawnProject(alice, "Cache lab", true);
        long privateId = createDrawnProject(alice, "Secret lab", false);

        // Visitors see count but cannot read/write authenticated star endpoints (CSRF + auth enforced).
        given().port(port).get("/api/v1/public/projects/" + publicId).then().statusCode(200)
                .body("starCount", equalTo(0));
        given().port(port).get("/api/v1/projects/" + publicId + "/star").then().statusCode(401);
        given().port(port).put("/api/v1/projects/" + publicId + "/star").then().statusCode(403);
        given().port(port).delete("/api/v1/projects/" + publicId + "/star").then().statusCode(403);
        io.restassured.filter.cookie.CookieFilter visitorCookies = new io.restassured.filter.cookie.CookieFilter();
        given().port(port).filter(visitorCookies).get("/api/v1/auth/csrf").then().statusCode(204);
        String visitorCsrf = visitorCookies.getCookieStore().getCookies().stream()
                .filter(cookie -> cookie.getName().equals("XSRF-TOKEN")).findFirst().orElseThrow().getValue();
        given().port(port).filter(visitorCookies).header("X-XSRF-TOKEN", visitorCsrf)
                .put("/api/v1/projects/" + publicId + "/star").then().statusCode(401);
        given().port(port).filter(visitorCookies).header("X-XSRF-TOKEN", visitorCsrf)
                .delete("/api/v1/projects/" + publicId + "/star").then().statusCode(401);
        given().port(port).get("/api/v1/projects/starred").then().statusCode(401);

        // Own public project and private project cannot be starred.
        alice.write().put("/api/v1/projects/" + publicId + "/star").then().statusCode(409);
        bob.write().put("/api/v1/projects/" + privateId + "/star").then().statusCode(404);
        alice.write().put("/api/v1/projects/" + privateId + "/star").then().statusCode(404);

        // Star, repeat idempotently, read state, unstar and repeat idempotently.
        bob.read().get("/api/v1/projects/" + publicId + "/star").then().statusCode(200)
                .body("starred", equalTo(false)).body("starCount", equalTo(0));
        bob.write().put("/api/v1/projects/" + publicId + "/star").then().statusCode(200)
                .body("starred", equalTo(true)).body("starCount", equalTo(1));
        bob.write().put("/api/v1/projects/" + publicId + "/star").then().statusCode(200)
                .body("starred", equalTo(true)).body("starCount", equalTo(1));
        bob.read().get("/api/v1/projects/" + publicId + "/star").then().statusCode(200)
                .body("starred", equalTo(true)).body("starCount", equalTo(1));
        given().port(port).get("/api/v1/public/projects/" + publicId).then().statusCode(200)
                .body("starCount", equalTo(1));
        alice.read().get("/api/v1/projects/" + publicId).then().statusCode(200)
                .body("starCount", equalTo(1));

        bob.write().delete("/api/v1/projects/" + publicId + "/star").then().statusCode(200)
                .body("starred", equalTo(false)).body("starCount", equalTo(0));
        bob.write().delete("/api/v1/projects/" + publicId + "/star").then().statusCode(200)
                .body("starred", equalTo(false)).body("starCount", equalTo(0));
    }

    @Test
    void keepsStarredListsPrivatePerAccountAndSupportsSearchAndSorting() {
        ApiSession alice = ApiSession.signUp(port);
        ApiSession bob = ApiSession.signUp(port);
        ApiSession carol = ApiSession.signUp(port);

        long alphaId = createDrawnProject(alice, "Alpha cache", true);
        long betaId = createDrawnProject(alice, "Beta queue", true);
        long gammaId = createEmptyProject(alice, "Gamma empty", true);

        // Bob stars alpha then gamma; Carol stars beta (and also alpha so alpha has 2 stars).
        bob.write().put("/api/v1/projects/" + alphaId + "/star").then().statusCode(200);
        bob.write().put("/api/v1/projects/" + gammaId + "/star").then().statusCode(200);
        carol.write().put("/api/v1/projects/" + betaId + "/star").then().statusCode(200);
        carol.write().put("/api/v1/projects/" + alphaId + "/star").then().statusCode(200);

        // Foreign isolation: Bob sees only his two (most recently starred first, including empty project); Carol sees
        // hers.
        bob.read().get("/api/v1/projects/starred").then().statusCode(200)
                .body("content.name", equalTo(List.of("Gamma empty", "Alpha cache")))
                .body("content[1].starCount", equalTo(2));
        carol.read().get("/api/v1/projects/starred").then().statusCode(200)
                .body("content.name", equalTo(List.of("Alpha cache", "Beta queue")));
        alice.read().get("/api/v1/projects/starred").then().statusCode(200)
                .body("content", hasSize(0));

        // Sort by most stars and search in /api/v1/projects/starred.
        bob.read().queryParam("sort", "stars").get("/api/v1/projects/starred").then().statusCode(200)
                .body("content.name", equalTo(List.of("Alpha cache", "Gamma empty")));
        bob.read().queryParam("q", "alpha").get("/api/v1/projects/starred").then().statusCode(200)
                .body("content.name", equalTo(List.of("Alpha cache")));
        bob.read().queryParam("sort", "unknown").get("/api/v1/projects/starred").then().statusCode(400);
    }

    @Test
    void hidesCountWhenUnpublishedRestoresOnRepublishAndReflectsDeactivationAndDeletion() {
        ApiSession admin = ApiSession.login(port, ADMIN_EMAIL, ADMIN_PASSWORD);
        ApiSession alice = ApiSession.signUp(port);
        ApiSession bob = ApiSession.signUp(port);
        ApiSession carol = ApiSession.signUp(port);
        var aliceMe = alice.read().get("/api/v1/users/me").jsonPath();
        long aliceId = aliceMe.getLong("id");
        String aliceEmail = aliceMe.getString("email");
        long bobId = bob.read().get("/api/v1/users/me").jsonPath().getLong("id");

        long projectA = createDrawnProject(alice, "Project A", true);
        long projectB = createDrawnProject(alice, "Project B", true);
        bob.write().put("/api/v1/projects/" + projectA + "/star").then().statusCode(200);
        carol.write().put("/api/v1/projects/" + projectA + "/star").then().statusCode(200);
        carol.write().put("/api/v1/projects/" + projectB + "/star").then().statusCode(200);

        // Unpublish hides count even on owner API and removes from starred list; republish restores count.
        alice.write().body("{\"visibility\":\"PRIVATE\"}").put("/api/v1/projects/" + projectA + "/visibility")
                .then().statusCode(200).body("starCount", equalTo(0));
        alice.read().get("/api/v1/projects/" + projectA).then().statusCode(200).body("starCount", equalTo(0));
        bob.read().get("/api/v1/projects/starred").then().statusCode(200)
                .body("page.totalElements", equalTo(0))
                .body("content", hasSize(0));

        alice.write().body("{\"visibility\":\"PUBLIC\"}").put("/api/v1/projects/" + projectA + "/visibility")
                .then().statusCode(200).body("starCount", equalTo(2));
        bob.read().get("/api/v1/projects/starred").then().statusCode(200)
                .body("page.totalElements", equalTo(1))
                .body("content.name", equalTo(List.of("Project A")));

        // Deactivating the project owner hides their projects from starred totals and Discover until reactivated.
        admin.write().post("/api/v1/admin/users/" + aliceId + "/deactivate").then().statusCode(200);
        bob.read().get("/api/v1/projects/starred").then().statusCode(200)
                .body("page.totalElements", equalTo(0))
                .body("content", hasSize(0));
        admin.write().post("/api/v1/admin/users/" + aliceId + "/reactivate").then().statusCode(200);
        alice = ApiSession.login(port, aliceEmail, "A secure integration password 2026!");
        bob.read().get("/api/v1/projects/starred").then().statusCode(200)
                .body("page.totalElements", equalTo(1))
                .body("content.name", equalTo(List.of("Project A")));

        // Discover sort=stars puts Project A (2) before Project B (1).
        given().port(port).queryParam("sort", "stars").get("/api/v1/public/projects").then().statusCode(200)
                .body("content.name", equalTo(List.of("Project A", "Project B")));

        // Deactivating Bob removes his star from Project A's count immediately; reactivating restores it.
        admin.write().post("/api/v1/admin/users/" + bobId + "/deactivate").then().statusCode(200);
        given().port(port).get("/api/v1/public/projects/" + projectA).then().statusCode(200)
                .body("starCount", equalTo(1));
        admin.write().post("/api/v1/admin/users/" + bobId + "/reactivate").then().statusCode(200);
        given().port(port).get("/api/v1/public/projects/" + projectA).then().statusCode(200)
                .body("starCount", equalTo(2));

        // Deleting Bob removes his star physically and updates the count.
        admin.write().delete("/api/v1/admin/users/" + bobId).then().statusCode(202);
        deletionService.completePending();
        accountDeletionService.completePending();
        assertThat(userRepository.findById(bobId)).isEmpty();
        given().port(port).get("/api/v1/public/projects/" + projectA).then().statusCode(200)
                .body("starCount", equalTo(1));

        // Deleting Project A removes it and its stars.
        alice.write().delete("/api/v1/projects/" + projectA).then().statusCode(202);
        deletionService.completePending();
        assertThat(projectRepository.findById(projectA)).isEmpty();
        carol.read().get("/api/v1/projects/starred").then().statusCode(200)
                .body("content.name", equalTo(List.of("Project B")));
    }

    @Test
    void servesPublicStarHistoryWithoutLeaksHidesPrivateOrDeletingAndSortsDiscoverByTrending() {
        ApiSession admin = ApiSession.login(port, ADMIN_EMAIL, ADMIN_PASSWORD);
        ApiSession alice = ApiSession.signUp(port);
        ApiSession bob = ApiSession.signUp(port);
        ApiSession carol = ApiSession.signUp(port);
        ApiSession dave = ApiSession.signUp(port);
        var aliceMe = alice.read().get("/api/v1/users/me").jsonPath();
        long aliceId = aliceMe.getLong("id");
        String aliceEmail = aliceMe.getString("email");

        long trendingId = createDrawnProject(alice, "Trending now", true);
        long oldPopularId = createDrawnProject(alice, "Old popular", true);
        long quietId = createDrawnProject(alice, "Quiet lab", true);
        long privateId = createDrawnProject(alice, "Private lab", false);

        // Anonymous visitor sees empty history on a public project with exact JSON keys (no starrer fields).
        Map<String, Object> emptyBody = given().port(port)
                .get("/api/v1/public/projects/" + trendingId + "/star-history")
                .then().statusCode(200)
                .body("grouping", equalTo("DAY"))
                .body("recentStars", equalTo(0))
                .body("points", hasSize(0))
                .extract().as(Map.class);
        assertThat(emptyBody.keySet()).containsExactlyInAnyOrder("grouping", "recentStars", "firstStarDate", "points");

        // Private and missing projects return 404.
        given().port(port).get("/api/v1/public/projects/" + privateId + "/star-history").then().statusCode(404);
        given().port(port).get("/api/v1/public/projects/999999/star-history").then().statusCode(404);

        // Give oldPopularId 3 stars backdated 40 days ago, and trendingId 1 star 2 days ago.
        bob.write().put("/api/v1/projects/" + oldPopularId + "/star").then().statusCode(200);
        carol.write().put("/api/v1/projects/" + oldPopularId + "/star").then().statusCode(200);
        dave.write().put("/api/v1/projects/" + oldPopularId + "/star").then().statusCode(200);
        bob.write().put("/api/v1/projects/" + trendingId + "/star").then().statusCode(200);

        Instant now = clock.instant();
        jdbcTemplate.update("UPDATE project_stars SET created_at = ? WHERE project_id = ?",
                Timestamp.from(now.minus(Duration.ofDays(40))), oldPopularId);
        jdbcTemplate.update("UPDATE project_stars SET created_at = ? WHERE project_id = ?",
                Timestamp.from(now.minus(Duration.ofDays(2))), trendingId);

        // Star history for trendingId matches count (1) and contains only aggregate point keys.
        var historyPath = given().port(port)
                .get("/api/v1/public/projects/" + trendingId + "/star-history")
                .then().statusCode(200)
                .body("grouping", equalTo("DAY"))
                .body("recentStars", equalTo(1))
                .extract().jsonPath();
        List<Map<String, Object>> points = historyPath.getList("points");
        assertThat(points).hasSize(4); // anchor + 3 days (day-2, day-1, today)
        assertThat(points.getFirst().get("total")).isEqualTo(0);
        assertThat(points.getLast().get("total")).isEqualTo(1);
        for (Map<String, Object> point : points) {
            assertThat(point.keySet()).containsExactlyInAnyOrder("from", "to", "added", "total");
        }

        // Discover sort=trending puts trendingId (1 recent, 1 total) ahead of oldPopularId (0 recent, 3 total) and
        // quietId (0 recent, 0 total).
        given().port(port).queryParam("sort", "trending").get("/api/v1/public/projects")
                .then().statusCode(200)
                .body("content.name", equalTo(List.of("Trending now", "Old popular", "Quiet lab")))
                .body("content.starCount", equalTo(List.of(1, 3, 0)))
                .body("content.recentStarCount", equalTo(List.of(1, 0, 0)));

        // Unstarring removes the star from the past as well.
        bob.write().delete("/api/v1/projects/" + trendingId + "/star").then().statusCode(200);
        given().port(port).get("/api/v1/public/projects/" + trendingId + "/star-history")
                .then().statusCode(200)
                .body("recentStars", equalTo(0))
                .body("points", hasSize(0));

        // Deactivated owner hides star history with 404 until reactivated.
        admin.write().post("/api/v1/admin/users/" + aliceId + "/deactivate").then().statusCode(200);
        given().port(port).get("/api/v1/public/projects/" + oldPopularId + "/star-history").then().statusCode(404);
        admin.write().post("/api/v1/admin/users/" + aliceId + "/reactivate").then().statusCode(200);
        given().port(port).get("/api/v1/public/projects/" + oldPopularId + "/star-history").then().statusCode(200)
                .body("recentStars", equalTo(0));

        // Project pending deletion returns 404 immediately BEFORE completePending() runs.
        ApiSession aliceReauth = ApiSession.login(port, aliceEmail, "A secure integration password 2026!");
        aliceReauth.write().delete("/api/v1/projects/" + oldPopularId).then().statusCode(202);
        given().port(port).get("/api/v1/public/projects/" + oldPopularId + "/star-history").then().statusCode(404);
        deletionService.completePending();
    }

    private long createEmptyProject(ApiSession owner, String name, boolean publish) {
        long id = owner.write().body("{\"name\":\"" + name + "\"}").post("/api/v1/projects")
                .then().statusCode(201).extract().jsonPath().getLong("id");
        if (publish) {
            owner.write().body("{\"visibility\":\"PUBLIC\"}").put("/api/v1/projects/" + id + "/visibility")
                    .then().statusCode(200);
        }
        return id;
    }

    private long createDrawnProject(ApiSession owner, String name, boolean publish) {
        long projectId = createEmptyProject(owner, name, false);
        long scenarioId = owner.write().body("{\"name\":\"Main\"}")
                .post("/api/v1/projects/" + projectId + "/scenarios")
                .then().statusCode(201).extract().jsonPath().getLong("id");
        owner.write().body("""
                {
                  "revision": 1,
                  "components": [
                    {
                      "key": "%s",
                      "templateKey": "redis",
                      "name": "Cache",
                      "position": { "x": 100, "y": 100 },
                      "profile": "DEFAULT",
                      "parameters": {}
                    }
                  ],
                  "connections": [],
                  "workload": null
                }
                """.formatted(UUID.randomUUID()))
                .put("/api/v1/projects/" + projectId + "/scenarios/" + scenarioId + "/graph")
                .then().statusCode(200);
        if (publish) {
            owner.write().body("{\"visibility\":\"PUBLIC\"}").put("/api/v1/projects/" + projectId + "/visibility")
                    .then().statusCode(200);
        }
        return projectId;
    }
}
