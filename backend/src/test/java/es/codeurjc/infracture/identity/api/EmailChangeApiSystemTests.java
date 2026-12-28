package es.codeurjc.infracture.identity.api;

import static es.codeurjc.infracture.shared.api.ProblemResponses.problem;
import static io.restassured.RestAssured.given;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.equalTo;
import static org.hamcrest.Matchers.greaterThan;
import static org.hamcrest.Matchers.notNullValue;
import static org.hamcrest.Matchers.nullValue;

import es.codeurjc.infracture.security.MutableClock;
import es.codeurjc.infracture.shared.TestDatabase;
import io.restassured.filter.cookie.CookieFilter;
import io.restassured.http.ContentType;
import io.restassured.path.json.JsonPath;
import io.restassured.response.Response;
import io.restassured.specification.RequestSpecification;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestMethodOrder;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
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
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class EmailChangeApiSystemTests {

    private static final String PASSWORD = "A secure email change pass 2026!";
    private static final Pattern CONFIRM_CODE_PATTERN = Pattern.compile("Confirmation code:\\s*(\\d{6})");
    private static final Pattern VERIFY_CODE_PATTERN = Pattern.compile("Verification code:\\s*(\\d{6})");

    static final TestDatabase testDatabase = TestDatabase.create();

    @Container
    static final GenericContainer<?> mailpit = new GenericContainer<>(AccountMailApiSystemTests.MAILPIT_IMAGE)
            .withExposedPorts(1025, 8025)
            .waitingFor(Wait.forHttp("/readyz").forPort(8025));

    @TestConfiguration
    static class ControlledClock {
        @Bean
        @Primary
        MutableClock testClock() {
            return new MutableClock(Instant.now());
        }
    }

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        testDatabase.register(registry);
        registry.add("infracture.mail.host", mailpit::getHost);
        registry.add("infracture.mail.port", () -> mailpit.getMappedPort(1025));
        registry.add("infracture.mail.encryption", () -> "none");
        registry.add("infracture.mail.username", () -> "");
        registry.add("infracture.mail.password", () -> "");
        registry.add("infracture.mail.from", () -> "no-reply@infracture.local");
        registry.add("infracture.mail.from-name", () -> "Infracture");
    }

    @LocalServerPort
    private int port;

    @Autowired
    private MutableClock clock;

    @Test
    @Order(1)
    void completesTwoInboxEmailChangeRotatesSessionsAndProtectsFreedEmail() throws Exception {
        String oldEmail = "change.old@example.test";
        String requestedEmail = "Change.New@example.test";
        String newEmail = "change.new@example.test";
        CookieFilter primary = registerAndLogin("change_ok", "Change Ok", oldEmail, PASSWORD);
        CookieFilter otherDevice = login(oldEmail, PASSWORD);

        // Unverified account starts with an EMAIL_VERIFICATION code that confirming must cancel.
        String initialVerifyCode = awaitCode(oldEmail, VERIFY_CODE_PATTERN, 1);

        // Request email change.
        Response requested = write(primary).body("""
                {"email":"%s","currentPassword":"%s"}
                """.formatted(requestedEmail, PASSWORD)).post("/api/v1/users/me/email-change");
        requested.then().statusCode(200)
                .body("pendingEmail", equalTo(newEmail))
                .body("codePending", equalTo(true))
                .body("resendAfterSeconds", greaterThan(0));

        String confirmCode = awaitCode(newEmail, CONFIRM_CODE_PATTERN, 1);
        assertThat(requested.asString()).doesNotContain(confirmCode);

        // Until confirmation, previous address still signs in and new address does not.
        login(oldEmail, PASSWORD);
        failLogin(newEmail, PASSWORD);
        // No warning has been sent to the previous inbox before confirmation.
        assertThat(messagesFor(oldEmail)).hasSize(1);

        // Confirming with the 6-digit code swaps email, verifies it, rotates cookies, and cancels old codes.
        Response confirmed = write(primary).body("""
                {"code":"%s"}
                """.formatted(confirmCode)).post("/api/v1/users/me/email-change/confirm");
        confirmed.then().statusCode(200)
                .body("email", equalTo(newEmail))
                .body("emailVerified", equalTo(true));
        assertThat(confirmed.getDetailedCookie("AuthToken").isHttpOnly()).isTrue();
        assertThat(confirmed.getDetailedCookie("RefreshToken").isHttpOnly()).isTrue();

        // Primary session stays valid; other device is revoked; old email no longer signs in; new email does.
        given().port(port).filter(primary).get("/api/v1/users/me")
                .then().statusCode(200)
                .body("email", equalTo(newEmail))
                .body("emailVerified", equalTo(true));
        given().port(port).filter(otherDevice).get("/api/v1/users/me").then().statusCode(401);
        write(otherDevice).post("/api/v1/auth/refresh").then().statusCode(401);
        failLogin(oldEmail, PASSWORD);
        login(newEmail, PASSWORD);

        // Code cannot be reused, and the old EMAIL_VERIFICATION code is no longer usable.
        write(primary).body("""
                {"code":"%s"}
                """.formatted(confirmCode)).post("/api/v1/users/me/email-change/confirm")
                .then().spec(problem(409, "No pending email change"));
        write(primary).body("""
                {"code":"%s"}
                """.formatted(initialVerifyCode)).post("/api/v1/users/me/email-verification/verify")
                .then().spec(problem(409, "Email is already verified"));

        // Previous inbox receives the warning email containing the masked new address and NEVER the full new address.
        String warningMessageId = awaitMessageWithSubject(oldEmail, "Your Infracture email address was changed");
        JsonPath warning = fetchMessage(warningMessageId);
        String text = warning.getString("Text");
        String html = warning.getString("HTML");
        assertThat(text)
                .contains("@change_ok")
                .contains("c***@e***.test")
                .contains("Signed out")
                .doesNotContainIgnoringCase(newEmail);
        assertThat(html)
                .contains("c***@e***.test")
                .doesNotContainIgnoringCase(newEmail);

        // ADR 0032: someone else registering the freed old email never gets authenticated by Alice's old token.
        CookieFilter newcomer = registerAndLogin("newcomer_ok", "Newcomer", oldEmail, PASSWORD);
        given().port(port).filter(otherDevice).get("/api/v1/users/me").then().statusCode(401);
        given().port(port).filter(newcomer).get("/api/v1/users/me")
                .then().statusCode(200).body("username", equalTo("newcomer_ok"));
    }

    @Test
    @Order(2)
    void checksPasswordFirstRejectsSameEmailAndEnforcesCooldownWithoutLosingPreviousPending() throws Exception {
        String oldEmail = "change.rules@example.test";
        CookieFilter alice = registerAndLogin("change_rules", "Change Rules", oldEmail, PASSWORD);
        registerAndLogin("change_bob", "Change Bob", "change.bob@example.test", PASSWORD);

        // Wrong password wins over both same-email and taken-email checks.
        write(alice).body("""
                {"email":"%s","currentPassword":"Wrong password 2026!"}
                """.formatted(oldEmail)).post("/api/v1/users/me/email-change")
                .then().spec(problem(400, "Current password is incorrect"));
        write(alice).body("""
                {"email":"change.bob@example.test","currentPassword":"Wrong password 2026!"}
                """).post("/api/v1/users/me/email-change")
                .then().spec(problem(400, "Current password is incorrect"));

        // Invalid email format -> 400; same address (case-insensitive) -> 400; taken address -> 409.
        write(alice).body("""
                {"email":"not-an-email","currentPassword":"%s"}
                """.formatted(PASSWORD)).post("/api/v1/users/me/email-change")
                .then().statusCode(400);
        write(alice).body("""
                {"email":"CHANGE.RULES@EXAMPLE.TEST","currentPassword":"%s"}
                """.formatted(PASSWORD)).post("/api/v1/users/me/email-change")
                .then().spec(problem(400, "New email must be different from your current email"));
        write(alice).body("""
                {"email":"CHANGE.BOB@EXAMPLE.TEST","currentPassword":"%s"}
                """.formatted(PASSWORD)).post("/api/v1/users/me/email-change")
                .then().spec(problem(409, "Email is already in use"));

        // Request first target, then hit 429 during cooldown trying to replace it -> previous pending & code survive.
        write(alice).body("""
                {"email":"first.target@example.test","currentPassword":"%s"}
                """.formatted(PASSWORD)).post("/api/v1/users/me/email-change")
                .then().statusCode(200);
        String firstCode = awaitCode("first.target@example.test", CONFIRM_CODE_PATTERN, 1);

        write(alice).body("""
                {"email":"second.target@example.test","currentPassword":"%s"}
                """.formatted(PASSWORD)).post("/api/v1/users/me/email-change")
                .then().statusCode(429)
                .header("Retry-After", notNullValue());

        given().port(port).filter(alice).get("/api/v1/users/me/email-change")
                .then().statusCode(200)
                .body("pendingEmail", equalTo("first.target@example.test"))
                .body("codePending", equalTo(true));

        // After cooldown, replacing cancels the first code and issues one for the second target.
        clock.advance(Duration.ofSeconds(61));
        write(alice).body("""
                {"email":"second.target@example.test","currentPassword":"%s"}
                """.formatted(PASSWORD)).post("/api/v1/users/me/email-change")
                .then().statusCode(200)
                .body("pendingEmail", equalTo("second.target@example.test"));
        String secondCode = awaitCode("second.target@example.test", CONFIRM_CODE_PATTERN, 1);

        write(alice).body("""
                {"code":"%s"}
                """.formatted(firstCode)).post("/api/v1/users/me/email-change/confirm")
                .then().spec(problem(400, "The code is invalid or has expired."));
        write(alice).body("""
                {"code":"%s"}
                """.formatted(secondCode)).post("/api/v1/users/me/email-change/confirm")
                .then().statusCode(200)
                .body("email", equalTo("second.target@example.test"));
    }

    @Test
    @Order(3)
    void endsPendingOnThreeFailuresOrExpiryAllowsResendWhileActiveAndHandlesTakenMeanwhile() throws Exception {
        String oldEmail = "change.survive@example.test";
        CookieFilter alice = registerAndLogin("change_surv", "Change Surv", oldEmail, PASSWORD);

        write(alice).body("""
                {"email":"survive.new@example.test","currentPassword":"%s"}
                """.formatted(PASSWORD)).post("/api/v1/users/me/email-change")
                .then().statusCode(200);
        String firstCode = awaitCode("survive.new@example.test", CONFIRM_CODE_PATTERN, 1);
        String wrong = firstCode.equals("000000") ? "111111" : "000000";

        // Within 10 minutes and < 3 failures, resending after cooldown works without re-entering password.
        clock.advance(Duration.ofSeconds(61));
        write(alice).post("/api/v1/users/me/email-change/code").then().statusCode(200)
                .body("pendingEmail", equalTo("survive.new@example.test"))
                .body("codePending", equalTo(true));
        String secondCode = awaitCode("survive.new@example.test", CONFIRM_CODE_PATTERN, 2);

        // Three failed attempts cancel the code and end the pending change (no password-less resend).
        for (int i = 0; i < 3; i++) {
            write(alice).body("""
                    {"code":"%s"}
                    """.formatted(wrong)).post("/api/v1/users/me/email-change/confirm")
                    .then().spec(problem(400, "The code is invalid or has expired."));
        }
        given().port(port).filter(alice).get("/api/v1/users/me/email-change")
                .then().statusCode(200)
                .body("pendingEmail", nullValue())
                .body("codePending", equalTo(false));
        write(alice).post("/api/v1/users/me/email-change/code")
                .then().spec(problem(409, "No pending email change"));

        // Re-requesting with password starts fresh; after 10 minutes expiry also ends the pending change.
        clock.advance(Duration.ofSeconds(61));
        write(alice).body("""
                {"email":"survive.new@example.test","currentPassword":"%s"}
                """.formatted(PASSWORD)).post("/api/v1/users/me/email-change")
                .then().statusCode(200);
        String thirdCode = awaitCode("survive.new@example.test", CONFIRM_CODE_PATTERN, 3);

        clock.advance(Duration.ofMinutes(11));
        write(alice).post("/api/v1/auth/refresh").then().statusCode(200);
        given().port(port).filter(alice).get("/api/v1/users/me/email-change")
                .then().statusCode(200)
                .body("pendingEmail", nullValue())
                .body("codePending", equalTo(false));
        write(alice).body("""
                {"code":"%s"}
                """.formatted(thirdCode)).post("/api/v1/users/me/email-change/confirm")
                .then().spec(problem(400, "The code is invalid or has expired."));
        write(alice).post("/api/v1/users/me/email-change/code")
                .then().spec(problem(409, "No pending email change"));

        // Re-request while free, then another account registers survive.new@example.test (not reserved).
        clock.advance(Duration.ofSeconds(61));
        write(alice).body("""
                {"email":"survive.new@example.test","currentPassword":"%s"}
                """.formatted(PASSWORD)).post("/api/v1/users/me/email-change")
                .then().statusCode(200);
        awaitCode("survive.new@example.test", CONFIRM_CODE_PATTERN, 4);

        registerAndLogin("stealer_one", "Stealer One", "survive.new@example.test", PASSWORD);
        awaitCode("survive.new@example.test", VERIFY_CODE_PATTERN, 1);
        int messagesBeforeResend = messagesFor("survive.new@example.test").size();

        // Resending while active detects the conflict, returns 409, cancels pending, and sends NO email.
        write(alice).post("/api/v1/users/me/email-change/code")
                .then().spec(problem(409, "Email is already in use"));
        given().port(port).filter(alice).get("/api/v1/users/me/email-change")
                .then().statusCode(200)
                .body("pendingEmail", nullValue())
                .body("codePending", equalTo(false));
        awaitBriefly(200);
        assertThat(messagesFor("survive.new@example.test")).hasSize(messagesBeforeResend);

        // Now test taken-meanwhile at confirmation time with a valid code.
        clock.advance(Duration.ofSeconds(61));
        write(alice).body("""
                {"email":"claimed.later@example.test","currentPassword":"%s"}
                """.formatted(PASSWORD)).post("/api/v1/users/me/email-change")
                .then().statusCode(200);
        String validCode = awaitCode("claimed.later@example.test", CONFIRM_CODE_PATTERN, 1);

        registerAndLogin("stealer_two", "Stealer Two", "claimed.later@example.test", PASSWORD);

        // Wrong code still returns 400 (code checked before uniqueness).
        write(alice).body("""
                {"code":"%s"}
                """.formatted(validCode.equals("000000") ? "111111" : "000000"))
                .post("/api/v1/users/me/email-change/confirm")
                .then().spec(problem(400, "The code is invalid or has expired."));

        // Valid code hits 409, keeps old email and session, cancels pending change, sends no warning.
        write(alice).body("""
                {"code":"%s"}
                """.formatted(validCode)).post("/api/v1/users/me/email-change/confirm")
                .then().spec(problem(409, "Email is already in use"));
        given().port(port).filter(alice).get("/api/v1/users/me")
                .then().statusCode(200).body("email", equalTo(oldEmail));
        given().port(port).filter(alice).get("/api/v1/users/me/email-change")
                .then().statusCode(200).body("pendingEmail", nullValue());
        assertThat(secondCode).isNotEqualTo(firstCode);
    }

    @Test
    @Order(4)
    void cancellationKeepsEmailVerificationCodeAndLocksAfterTenFailuresWithoutBlockingLogin() throws Exception {
        String oldEmail = "change.cancel@example.test";
        CookieFilter alice = registerAndLogin("change_cancel", "Change Cancel", oldEmail, PASSWORD);
        String originalVerifyCode = awaitCode(oldEmail, VERIFY_CODE_PATTERN, 1);

        // Request change and cancel -> EMAIL_VERIFICATION code still works!
        write(alice).body("""
                {"email":"cancelled.target@example.test","currentPassword":"%s"}
                """.formatted(PASSWORD)).post("/api/v1/users/me/email-change")
                .then().statusCode(200);
        awaitCode("cancelled.target@example.test", CONFIRM_CODE_PATTERN, 1);

        write(alice).delete("/api/v1/users/me/email-change").then().statusCode(204);
        // Deleting again is idempotent.
        write(alice).delete("/api/v1/users/me/email-change").then().statusCode(204);

        write(alice).body("""
                {"code":"%s"}
                """.formatted(originalVerifyCode)).post("/api/v1/users/me/email-verification/verify")
                .then().statusCode(200).body("emailVerified", equalTo(true));

        // 10 accumulated failures across codes (3+3+3+1) lock EMAIL_CHANGE for 15 minutes without blocking sign-in.
        for (int round = 1; round <= 3; round++) {
            clock.advance(Duration.ofSeconds(61));
            write(alice).body("""
                    {"email":"lock.target@example.test","currentPassword":"%s"}
                    """.formatted(PASSWORD)).post("/api/v1/users/me/email-change")
                    .then().statusCode(200);
            String code = awaitCode("lock.target@example.test", CONFIRM_CODE_PATTERN, round);
            String wrong = code.equals("000000") ? "111111" : "000000";
            for (int attempt = 1; attempt <= 3; attempt++) {
                write(alice).body("""
                        {"code":"%s"}
                        """.formatted(wrong)).post("/api/v1/users/me/email-change/confirm")
                        .then().statusCode(400);
            }
        }
        clock.advance(Duration.ofSeconds(61));
        write(alice).body("""
                {"email":"lock.target@example.test","currentPassword":"%s"}
                """.formatted(PASSWORD)).post("/api/v1/users/me/email-change")
                .then().statusCode(200);
        String finalCode = awaitCode("lock.target@example.test", CONFIRM_CODE_PATTERN, 4);
        String finalWrong = finalCode.equals("000000") ? "111111" : "000000";
        write(alice).body("""
                {"code":"%s"}
                """.formatted(finalWrong)).post("/api/v1/users/me/email-change/confirm")
                .then().statusCode(429)
                .header("Retry-After", notNullValue())
                .body("retryAfterSeconds", greaterThan(0));

        // Normal login is unaffected by EMAIL_CHANGE lockout.
        login(oldEmail, PASSWORD);

        // Direct PUT /api/v1/users/me/email does not exist even with valid session, CSRF, and password.
        write(alice).body("""
                {"email":"direct.bypass@example.test","currentPassword":"%s"}
                """.formatted(PASSWORD)).put("/api/v1/users/me/email")
                .then().statusCode(404);
        given().port(port).filter(alice).get("/api/v1/users/me")
                .then().statusCode(200).body("email", equalTo(oldEmail));
    }

    private CookieFilter registerAndLogin(String username, String displayName, String email, String password) {
        CookieFilter cookies = new CookieFilter();
        write(cookies).body("""
                {"username":"%s","displayName":"%s","email":"%s","password":"%s"}
                """.formatted(username, displayName, email, password))
                .post("/api/v1/users")
                .then().statusCode(201);
        return login(email, password);
    }

    private CookieFilter login(String email, String password) {
        CookieFilter cookies = new CookieFilter();
        write(cookies).body("""
                {"email":"%s","password":"%s"}
                """.formatted(email, password))
                .post("/api/v1/auth/login")
                .then().statusCode(200);
        return cookies;
    }

    private void failLogin(String email, String password) {
        CookieFilter cookies = new CookieFilter();
        write(cookies).body("""
                {"email":"%s","password":"%s"}
                """.formatted(email, password))
                .post("/api/v1/auth/login")
                .then().statusCode(401);
    }

    private RequestSpecification write(CookieFilter cookies) {
        given().port(port).filter(cookies).get("/api/v1/auth/csrf").then().statusCode(204);
        String csrf = cookies.getCookieStore().getCookies().stream()
                .filter(cookie -> cookie.getName().equals("XSRF-TOKEN"))
                .findFirst().orElseThrow().getValue();
        return given().port(port).filter(cookies).header("X-XSRF-TOKEN", csrf).contentType(ContentType.JSON);
    }

    private String awaitCode(String recipient, Pattern pattern, int expectedCount) throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
        while (System.nanoTime() < deadline) {
            List<String> ids = messagesFor(recipient);
            if (ids.size() >= expectedCount) {
                JsonPath message = fetchMessage(ids.getFirst());
                Matcher matcher = pattern.matcher(message.getString("Text"));
                if (matcher.find()) {
                    return matcher.group(1);
                }
            }
            awaitBriefly(100);
        }
        throw new AssertionError("No matching code arrived in Mailpit for " + recipient);
    }

    private String awaitMessageWithSubject(String recipient, String subject) throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
        while (System.nanoTime() < deadline) {
            Response search = given()
                    .baseUri("http://" + mailpit.getHost() + ":" + mailpit.getMappedPort(8025))
                    .queryParam("query", "to:" + recipient)
                    .get("/api/v1/search");
            List<java.util.Map<String, Object>> messages = search.jsonPath().getList("messages");
            if (messages != null) {
                for (var message : messages) {
                    if (subject.equals(message.get("Subject"))) {
                        return String.valueOf(message.get("ID"));
                    }
                }
            }
            awaitBriefly(100);
        }
        throw new AssertionError("No message with subject '" + subject + "' arrived in Mailpit for " + recipient);
    }

    private static void awaitBriefly(long millis) throws InterruptedException {
        new CountDownLatch(1).await(millis, TimeUnit.MILLISECONDS);
    }

    private List<String> messagesFor(String recipient) {
        Response search = given()
                .baseUri("http://" + mailpit.getHost() + ":" + mailpit.getMappedPort(8025))
                .queryParam("query", "to:" + recipient)
                .get("/api/v1/search");
        List<String> ids = search.jsonPath().getList("messages.ID");
        return ids == null ? List.of() : ids;
    }

    private JsonPath fetchMessage(String id) {
        return given()
                .baseUri("http://" + mailpit.getHost() + ":" + mailpit.getMappedPort(8025))
                .get("/api/v1/message/" + id)
                .then().statusCode(200)
                .extract().jsonPath();
    }
}
