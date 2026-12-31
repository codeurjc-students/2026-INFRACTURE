package es.codeurjc.infracture.identity.api;

import static io.restassured.RestAssured.given;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.equalTo;

import es.codeurjc.infracture.identity.application.UserService;
import es.codeurjc.infracture.identity.domain.User;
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
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;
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
class PasswordRecoveryApiSystemTests {

    private static final String PASSWORD = "A secure recovery api password 2026!";
    private static final String NEW_PASSWORD = "Another recovery api password 2027!";
    private static final Pattern CODE_PATTERN = Pattern.compile("Recovery code:\\s*(\\d{6})");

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

    @Autowired
    private UserService userService;

    @Test
    void recoversVerifiedAccountRevokesExistingSessionsSendsNoticeWithoutSigningInAndRejectsReuse() throws Exception {
        userService.createVerifiedUser("rec_verified", "Rec Verified", "rec.verified@example.test", PASSWORD);

        // Existing active session on another browser/device.
        CookieFilter existingSession = new CookieFilter();
        login(existingSession, "rec.verified@example.test", PASSWORD);
        given().port(port).filter(existingSession).get("/api/v1/users/me").then().statusCode(200);

        // Unauthenticated caller requests recovery code.
        CookieFilter anon = new CookieFilter();
        write(anon).body("""
                {"email":"REC.VERIFIED@example.test"}
                """).post("/api/v1/auth/password-recovery/code")
                .then().statusCode(202)
                .body("resendAfterSeconds", equalTo(60));

        String code = awaitRecoveryCode("rec.verified@example.test", 1);

        // Weak password fails policy 400 without consuming the code.
        write(anon).body("""
                {"email":"rec.verified@example.test","code":"%s","newPassword":"short"}
                """.formatted(code)).post("/api/v1/auth/password-recovery/reset")
                .then().statusCode(400);

        // Reset succeeds with 204 and emits no session cookies.
        Response resetResponse = write(anon).body("""
                {"email":"rec.verified@example.test","code":"%s","newPassword":"%s"}
                """.formatted(code, NEW_PASSWORD)).post("/api/v1/auth/password-recovery/reset");
        resetResponse.then().statusCode(204);
        assertThat(resetResponse.getHeaders().getValues("Set-Cookie")).isEmpty();

        // Caller is still not signed in.
        given().port(port).filter(anon).get("/api/v1/users/me").then().statusCode(401);

        // Previous browser's access and refresh tokens are both revoked.
        given().port(port).filter(existingSession).get("/api/v1/users/me").then().statusCode(401);
        write(existingSession).post("/api/v1/auth/refresh").then().statusCode(401);

        // Security notice arrives stating all active sessions were signed out.
        String noticeText = awaitMessageText("rec.verified@example.test", "Your Infracture password was reset", 1);
        assertThat(noticeText).contains("all active sessions on your account have been signed out");

        // Reusing the consumed code fails with uniform 400.
        write(anon).body("""
                {"email":"rec.verified@example.test","code":"%s","newPassword":"%s"}
                """.formatted(code, "Third valid password 2028!")).post("/api/v1/auth/password-recovery/reset")
                .then().statusCode(400)
                .body("detail", equalTo("The code is invalid or has expired."));

        // Old password fails, new password signs in cleanly.
        write(anon).body("""
                {"email":"rec.verified@example.test","password":"%s"}
                """.formatted(PASSWORD)).post("/api/v1/auth/login").then().statusCode(401);
        login(anon, "rec.verified@example.test", NEW_PASSWORD);
        given().port(port).filter(anon).get("/api/v1/users/me").then().statusCode(200);
    }

    @Test
    void excludesUnverifiedDeactivatedAndUnknownAccountsWithUniformResponsesAndZeroRecoveryMails() throws Exception {
        // Register an unverified user via public registration.
        CookieFilter unverifiedReg = new CookieFilter();
        write(unverifiedReg).body("""
                {"username":"rec_unver","displayName":"Rec Unver","email":"rec.unver@example.test","password":"%s"}
                """.formatted(PASSWORD)).post("/api/v1/users").then().statusCode(201);

        User deactivated = userService.createVerifiedUser(
                "rec_deact", "Rec Deact", "rec.deact@example.test", PASSWORD);
        userService.deactivateAccount(deactivated.getId());

        // Sentinel verified account requested after the ineligible ones proves async queue drained.
        userService.createVerifiedUser("rec_sentinel", "Rec Sentinel", "rec.sentinel@example.test", PASSWORD);

        CookieFilter anon = new CookieFilter();
        for (String email : List.of(
                "rec.unver@example.test",
                "rec.deact@example.test",
                "does.not.exist@example.test",
                "rec.sentinel@example.test")) {
            write(anon).body("""
                    {"email":"%s"}
                    """.formatted(email)).post("/api/v1/auth/password-recovery/code")
                    .then().statusCode(202)
                    .body("resendAfterSeconds", equalTo(60));
        }

        // Wait for sentinel's recovery email so all prior queued jobs have completed.
        awaitRecoveryCode("rec.sentinel@example.test", 1);

        assertThat(countMessages("rec.unver@example.test", "Reset your Infracture password")).isZero();
        assertThat(countMessages("rec.deact@example.test", "Reset your Infracture password")).isZero();
        assertThat(countMessages("does.not.exist@example.test", "Reset your Infracture password")).isZero();

        for (String email : List.of("rec.unver@example.test", "rec.deact@example.test",
                "does.not.exist@example.test")) {
            write(anon).body("""
                    {"email":"%s","code":"123456","newPassword":"%s"}
                    """.formatted(email, NEW_PASSWORD)).post("/api/v1/auth/password-recovery/reset")
                    .then().statusCode(400)
                    .body("detail", equalTo("The code is invalid or has expired."));
        }
    }

    @Test
    void locksRecoveryWithUniform400WithoutBlockingNormalSignInAndAllowsAdminSelfServiceRecovery() throws Exception {
        userService.createVerifiedUser("rec_lock", "Rec Lock", "rec.lock@example.test", PASSWORD);
        CookieFilter anon = new CookieFilter();

        String fourthValidCode = null;
        for (int round = 0; round < 4; round++) {
            if (round > 0) {
                clock.advance(Duration.ofSeconds(61));
            }
            write(anon).body("""
                    {"email":"rec.lock@example.test"}
                    """).post("/api/v1/auth/password-recovery/code")
                    .then().statusCode(202)
                    .body("resendAfterSeconds", equalTo(60));
            String code = awaitRecoveryCode("rec.lock@example.test", round + 1);
            fourthValidCode = code;
            String wrong = code.equals("000000") ? "111111" : "000000";
            int tries = round < 3 ? 3 : 1;
            for (int t = 0; t < tries; t++) {
                // Even the 10th failure returns uniform 400 (never 429).
                write(anon).body("""
                        {"email":"rec.lock@example.test","code":"%s","newPassword":"%s"}
                        """.formatted(wrong, NEW_PASSWORD)).post("/api/v1/auth/password-recovery/reset")
                        .then().statusCode(400)
                        .body("detail", equalTo("The code is invalid or has expired."));
            }
        }

        // Valid 4th code is rejected while locked, still with uniform 400.
        write(anon).body("""
                {"email":"rec.lock@example.test","code":"%s","newPassword":"%s"}
                """.formatted(fourthValidCode, NEW_PASSWORD)).post("/api/v1/auth/password-recovery/reset")
                .then().statusCode(400)
                .body("detail", equalTo("The code is invalid or has expired."));

        // Normal sign-in is never blocked by recovery lockout.
        CookieFilter owner = new CookieFilter();
        login(owner, "rec.lock@example.test", PASSWORD);
        given().port(port).filter(owner).get("/api/v1/users/me").then().statusCode(200);

        // Admin self-service recovery works identically (admin-test.properties seeds admin@example.com).
        write(anon).body("""
                {"email":"admin@example.com"}
                """).post("/api/v1/auth/password-recovery/code")
                .then().statusCode(202)
                .body("resendAfterSeconds", equalTo(60));
        String adminCode = awaitRecoveryCode("admin@example.com", 1);
        write(anon).body("""
                {"email":"admin@example.com","code":"%s","newPassword":"%s"}
                """.formatted(adminCode, "Admin Recovered Password 2027!")).post("/api/v1/auth/password-recovery/reset")
                .then().statusCode(204);
        CookieFilter adminCookies = new CookieFilter();
        login(adminCookies, "admin@example.com", "Admin Recovered Password 2027!");
        given().port(port).filter(adminCookies).get("/api/v1/users/me")
                .then().statusCode(200).body("role", equalTo("ADMIN"));
    }

    @Test
    void enforcesCsrfRejectsMalformedEmailsAndRejectsUnknownFields() {
        // Missing CSRF token is rejected with 403 on both public endpoints.
        given().port(port).contentType(ContentType.JSON)
                .body("""
                        {"email":"someone@example.test"}
                        """).post("/api/v1/auth/password-recovery/code")
                .then().statusCode(403);
        given().port(port).contentType(ContentType.JSON)
                .body("""
                        {"email":"someone@example.test","code":"123456","newPassword":"%s"}
                        """.formatted(NEW_PASSWORD)).post("/api/v1/auth/password-recovery/reset")
                .then().statusCode(403);

        CookieFilter anon = new CookieFilter();
        write(anon).body("""
                {"email":"not-an-email"}
                """).post("/api/v1/auth/password-recovery/code")
                .then().statusCode(400);

        write(anon).body("""
                {"email":"someone@example.test","role":"ADMIN"}
                """).post("/api/v1/auth/password-recovery/code")
                .then().statusCode(400);

        write(anon).body("""
                {"email":"someone@example.test","code":"123456","newPassword":"%s","extra":true}
                """.formatted(NEW_PASSWORD)).post("/api/v1/auth/password-recovery/reset")
                .then().statusCode(400);
    }

    private void login(CookieFilter cookies, String email, String password) {
        write(cookies).body("""
                {"email":"%s","password":"%s"}
                """.formatted(email, password)).post("/api/v1/auth/login").then().statusCode(200);
    }

    private RequestSpecification write(CookieFilter cookies) {
        Response csrf = given().port(port).filter(cookies).get("/api/v1/auth/csrf");
        csrf.then().statusCode(204);
        String token = cookies.getCookieStore().getCookies().stream()
                .filter(c -> "XSRF-TOKEN".equals(c.getName()))
                .map(org.apache.http.cookie.Cookie::getValue)
                .findFirst().orElseThrow();
        return given().port(port).filter(cookies).contentType(ContentType.JSON).header("X-XSRF-TOKEN", token);
    }

    private String awaitRecoveryCode(String recipient, int expectedCount) throws Exception {
        String text = awaitMessageText(recipient, "Reset your Infracture password", expectedCount);
        Matcher matcher = CODE_PATTERN.matcher(text);
        assertThat(matcher.find()).as("Recovery code in mail body: %s", text).isTrue();
        return matcher.group(1);
    }

    private String awaitMessageText(String recipient, String subject, int expectedCount) throws Exception {
        String mailpitBase = "http://" + mailpit.getHost() + ":" + mailpit.getMappedPort(8025);
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
        while (System.nanoTime() < deadline) {
            Response list = given().get(mailpitBase + "/api/v1/messages");
            if (list.statusCode() == 200) {
                JsonPath json = list.jsonPath();
                List<java.util.Map<String, Object>> messages = json.getList("messages");
                if (messages != null) {
                    List<String> matchingIds = messages.stream()
                            .filter(msg -> subject.equals(msg.get("Subject")))
                            .filter(msg -> hasRecipient(msg, recipient))
                            .map(msg -> (String) msg.get("ID"))
                            .toList();
                    if (matchingIds.size() >= expectedCount) {
                        Response detail = given().get(mailpitBase + "/api/v1/message/" + matchingIds.getFirst());
                        if (detail.statusCode() == 200) {
                            return detail.jsonPath().getString("Text");
                        }
                    }
                }
            }
            Thread.sleep(100);
        }
        throw new AssertionError("Expected " + expectedCount + " Mailpit message(s) '" + subject
                + "' for " + recipient);
    }

    private int countMessages(String recipient, String subject) {
        String mailpitBase = "http://" + mailpit.getHost() + ":" + mailpit.getMappedPort(8025);
        Response list = given().get(mailpitBase + "/api/v1/messages");
        list.then().statusCode(200);
        List<java.util.Map<String, Object>> messages = list.jsonPath().getList("messages");
        if (messages == null) {
            return 0;
        }
        return (int) messages.stream()
                .filter(msg -> subject.equals(msg.get("Subject")))
                .filter(msg -> hasRecipient(msg, recipient))
                .count();
    }

    @SuppressWarnings("unchecked")
    private boolean hasRecipient(java.util.Map<String, Object> msg, String recipient) {
        List<java.util.Map<String, Object>> to = (List<java.util.Map<String, Object>>) msg.get("To");
        if (to == null) {
            return false;
        }
        return to.stream().anyMatch(entry -> recipient.equalsIgnoreCase((String) entry.get("Address")));
    }
}
