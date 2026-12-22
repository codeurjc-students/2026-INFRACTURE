package es.codeurjc.infracture.project.api;

import static es.codeurjc.infracture.shared.api.ProblemResponses.problem;
import static io.restassured.RestAssured.given;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.empty;
import static org.hamcrest.Matchers.emptyOrNullString;
import static org.hamcrest.Matchers.equalTo;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.not;
import static org.hamcrest.Matchers.nullValue;

import es.codeurjc.infracture.shared.TestDatabase;
import io.restassured.response.ValidatableResponse;
import io.restassured.specification.RequestSpecification;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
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

// What a profile shows besides the name and the photo: the bio, the pinned projects and the activity.
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@TestPropertySource("classpath:admin-test.properties")
class ProfileApiSystemTests {

    private static final String PINNED = "/api/v1/projects/pinned";

    static final TestDatabase testDatabase = TestDatabase.create();

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        testDatabase.register(registry);
    }

    @LocalServerPort
    private int port;

    @Autowired
    private JdbcTemplate jdbc;

    private ApiSession alice;
    private String username;

    @BeforeEach
    void signUp() {
        alice = ApiSession.signUp(port);
        username = alice.read().get("/api/v1/users/me").then().statusCode(200).extract().path("username");
    }

    @Test
    void publishesTheBioAndKeepsItUntilItIsClearedOrReplaced() {
        alice.read().get("/api/v1/users/me").then().body("bio", nullValue());

        updateProfile("{\"bio\":\"  I break caches \"}").statusCode(200).body("bio", equalTo("I break caches"));
        updateProfile("{\"displayName\":\"Renamed\"}").statusCode(200).body("bio", equalTo("I break caches"));
        anonymous().get("/api/v1/public/users/" + username).then().statusCode(200)
                .body("displayName", equalTo("Renamed")).body("bio", equalTo("I break caches"));

        updateProfile("{\"bio\":\"" + "x".repeat(161) + "\"}")
                .spec(problem(400, containsString("160 characters")));
        updateProfile("{\"bio\":\" \"}").statusCode(200).body("bio", nullValue());
        anonymous().get("/api/v1/public/users/" + username).then().body("bio", nullValue());
    }

    @Test
    void showsThePinnedProjectsToEveryoneInTheChosenOrder() {
        long cache = createPublicProject("Cache");
        long queue = createPublicProject("Queue");
        long worker = createPublicProject("Worker");

        alice.read().get(PINNED).then().statusCode(200).body("$", empty());
        pin(cache, worker, queue).statusCode(200).body("name", equalTo(List.of("Cache", "Worker", "Queue")));
        // The same places in another order.
        pin(queue, worker, cache).statusCode(200).body("name", equalTo(List.of("Queue", "Worker", "Cache")));

        alice.read().get(PINNED).then().statusCode(200).body("name", equalTo(List.of("Queue", "Worker", "Cache")));
        anonymous().get(publicPinned()).then().statusCode(200)
                .body("name", equalTo(List.of("Queue", "Worker", "Cache")))
                .body("[0].author.username", equalTo(username));

        pin().statusCode(200).body("$", empty());
        alice.read().get(PINNED).then().body("$", empty());
    }

    @Test
    void pinsOnlyPublicProjectsAndForgetsTheOnesMadePrivate() {
        long open = createPublicProject("Open");
        long next = createPublicProject("Next");
        long secret = createProject("Secret");
        pin(open).statusCode(200);

        pin(next, secret).spec(problem(404, "Public project not found"));
        alice.read().get(PINNED).then().body("name", equalTo(List.of("Open")));

        changeVisibility(open, "PRIVATE");
        alice.read().get(PINNED).then().body("$", empty());
        anonymous().get(publicPinned()).then().body("$", empty());
        changeVisibility(open, "PUBLIC");
        alice.read().get(PINNED).then().body("$", empty());
        pin(next).statusCode(200).body("name", equalTo(List.of("Next")));
    }

    @ParameterizedTest
    @ValueSource(strings = { "{}", "{\"projectIds\":[null]}", "{\"projectIds\":[1,1]}", "{\"projectIds\":[1,2,3,4]}",
            "{\"projectIds\":[],\"owner\":1}" })
    void refusesAnInvalidListOfPinnedProjects(String body) {
        alice.write().body(body).put(PINNED).then().spec(problem(400, not(emptyOrNullString())));
    }

    @Test
    void changesNothingWhenOneOfTheProjectsIsNotOwn() {
        long own = createPublicProject("Own");
        long other = createPublicProject("Other");
        pin(own).statusCode(200);
        ApiSession bob = ApiSession.signUp(port);
        long foreign = bob.write().body("{\"name\":\"Foreign\"}").post("/api/v1/projects").then().statusCode(201)
                .extract().jsonPath().getLong("id");
        bob.write().body("{\"visibility\":\"PUBLIC\"}").put(path(foreign) + "/visibility").then().statusCode(200);

        pin(other, foreign).spec(problem(404, "Public project not found"));

        alice.read().get(PINNED).then().body("name", equalTo(List.of("Own")));
        bob.read().get(PINNED).then().body("$", empty());
    }

    @Test
    void freesThePlaceOfAPinnedProjectThatIsBeingDeleted() {
        long doomed = createPublicProject("Doomed");
        long next = createPublicProject("Next");
        pin(doomed).statusCode(200);
        // The mark alone, so the row and its place are still there.
        jdbc.update("UPDATE projects SET deletion_requested_at = now() WHERE id = ?", doomed);

        alice.read().get(PINNED).then().body("$", empty());
        pin(doomed).spec(problem(404, "Public project not found"));
        pin(next).statusCode(200).body("name", equalTo(List.of("Next")));
    }

    @Test
    void twoReplacementsAtOnceLeaveOneOfTheTwo() throws Exception {
        long a = createPublicProject("A");
        long b = createPublicProject("B");
        long c = createPublicProject("C");
        List<List<Long>> choices = List.of(List.of(a, b, c), List.of(c, a, b));
        for (int round = 0; round < 5; round++) {
            // One at a time: each write uses the CSRF token it has just asked for.
            List<RequestSpecification> writes = choices.stream()
                    .map(ids -> alice.write().body("{\"projectIds\":" + ids + "}")).toList();
            List<CompletableFuture<Integer>> replies = writes.stream()
                    .map(write -> CompletableFuture.supplyAsync(() -> write.put(PINNED).statusCode())).toList();
            for (CompletableFuture<Integer> reply : replies) {
                assertThat(reply.get(10, TimeUnit.SECONDS)).isEqualTo(200);
            }
            assertThat(alice.read().get(PINNED).then().extract().jsonPath().getList("id", Long.class))
                    .isIn(choices);
        }
    }

    @Test
    void tellsTheOwnerAllTheActivityAndOthersOnlyThatOfPublicProjects() {
        long open = createPublicProject("Open");
        createProject("Secret");
        alice.write().body("{\"name\":\"Main\"}").post(path(open) + "/scenarios").then().statusCode(201);
        long today = LocalDate.now(ZoneOffset.UTC).toEpochDay();

        alice.read().queryParam("zone", "UTC").get("/api/v1/users/me/activity").then().statusCode(200)
                .body("days", hasSize(1))
                .body("days[0].projects", equalTo(2))
                .body("days[0].scenarios", equalTo(1))
                .body("days[0].runs", equalTo(0));
        // Asking for another zone changes nothing here: it would tell the hour of each run.
        String date = anonymous().queryParam("zone", "Pacific/Kiritimati").get(publicActivity()).then()
                .statusCode(200)
                .body("days", hasSize(1))
                .body("days[0].projects", equalTo(1))
                .body("days[0].scenarios", equalTo(1))
                .extract().path("days[0].date");
        assertThat(LocalDate.parse(date).toEpochDay()).isBetween(today, today + 1);

        alice.read().queryParam("zone", "Europe/Madrid").get("/api/v1/users/me/activity").then().statusCode(200);
        alice.read().queryParam("zone", "Mars/Base").get("/api/v1/users/me/activity")
                .then().spec(problem(400, not(emptyOrNullString())));
    }

    @Test
    void hidesTheProfileOfAnInactiveAccountAndTheOwnOnesWithoutASession() {
        anonymous().get(publicPinned()).then().statusCode(200);
        anonymous().get(publicActivity()).then().statusCode(200);
        anonymous().get(PINNED).then().statusCode(401);
        anonymous().get("/api/v1/users/me/activity").then().statusCode(401);

        jdbc.update("UPDATE users SET active = FALSE WHERE username = ?", username);

        anonymous().get(publicPinned()).then().spec(problem(404, "User not found"));
        anonymous().get(publicActivity()).then().spec(problem(404, "User not found"));
    }

    private RequestSpecification anonymous() {
        return given().port(port);
    }

    private String publicPinned() {
        return "/api/v1/public/users/" + username + "/pinned-projects";
    }

    private String publicActivity() {
        return "/api/v1/public/users/" + username + "/activity";
    }

    private static String path(long project) {
        return "/api/v1/projects/" + project;
    }

    private ValidatableResponse updateProfile(String body) {
        return alice.write().body(body).patch("/api/v1/users/me").then();
    }

    private ValidatableResponse pin(long... ids) {
        return alice.write().body("{\"projectIds\":" + Arrays.toString(ids) + "}").put(PINNED).then();
    }

    private long createProject(String name) {
        return alice.write().body("{\"name\":\"" + name + "\"}").post("/api/v1/projects").then().statusCode(201)
                .extract().jsonPath().getLong("id");
    }

    private long createPublicProject(String name) {
        long project = createProject(name);
        changeVisibility(project, "PUBLIC");
        return project;
    }

    private void changeVisibility(long project, String visibility) {
        alice.write().body("{\"visibility\":\"" + visibility + "\"}").put(path(project) + "/visibility")
                .then().statusCode(200);
    }
}
