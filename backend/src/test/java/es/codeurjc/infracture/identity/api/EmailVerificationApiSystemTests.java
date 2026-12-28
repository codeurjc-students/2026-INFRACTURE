package es.codeurjc.infracture.identity.api;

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
class EmailVerificationApiSystemTests {

    private static final String PASSWORD = "A secure verify api password 2026!";
    private static final String NEW_PASSWORD = "Another verify api password 2027!";
    private static final Pattern CODE_PATTERN = Pattern.compile("Verification code:\\s*(\\d{6})");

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
    void registersUnverifiedSendsRealCodeToMailpitVerifiesAndRejectsReuse() throws Exception {
        CookieFilter cookies = registerAndLogin("verify_ok", "Verify Ok", "verify.ok@example.test", PASSWORD);

        // Status immediately shows pending code and 60s default resend cooldown.
        Response status = given().port(port).filter(cookies).get("/api/v1/users/me/email-verification");
        status.then().statusCode(200)
                .body("emailVerified", equalTo(false))
                .body("codePending", equalTo(true))
                .body("resendAfterSeconds", greaterThan(0));

        String code = awaitVerificationCode("verify.ok@example.test", 1);
        // Code must never appear in status or verify API responses.
        assertThat(status.asString()).doesNotContain(code);

        // Wrong code returns uniform 400.
        String wrong = code.equals("000000") ? "111111" : "000000";
        write(cookies).body("""
                {"code":"%s"}
                """.formatted(wrong)).post("/api/v1/users/me/email-verification/verify")
                .then().statusCode(400)
                .body("detail", equalTo("The code is invalid or has expired."));

        // Real code verifies and updates UserDTO.emailVerified.
        Response verified = write(cookies).body("""
                {"code":"%s"}
                """.formatted(code)).post("/api/v1/users/me/email-verification/verify");
        verified.then().statusCode(200)
                .body("emailVerified", equalTo(true));
        assertThat(verified.asString()).doesNotContain(code);

        // Already-verified account receives 409 on both verify and resend.
        write(cookies).body("""
                {"code":"%s"}
                """.formatted(code)).post("/api/v1/users/me/email-verification/verify")
                .then().statusCode(409);
        write(cookies).post("/api/v1/users/me/email-verification/code")
                .then().statusCode(409);
    }

    @Test
    @Order(2)
    void enforcesSixtySecondCooldownCancelsOldCodeOnResendAndHonorsEmailAndPasswordChangeCancellations()
            throws Exception {
        CookieFilter cookies = registerAndLogin("verify_resend", "Verify Resend",
                "verify.resend@example.test", PASSWORD);
        String firstCode = awaitVerificationCode("verify.resend@example.test", 1);

        // Immediate resend hits default 60s cooldown with Retry-After header.
        Response limited = write(cookies).post("/api/v1/users/me/email-verification/code");
        limited.then().statusCode(429)
                .header("Retry-After", notNullValue())
                .body("retryAfterSeconds", greaterThan(0));

        // Advance clock by 61 seconds and request a new code.
        clock.advance(Duration.ofSeconds(61));
        write(cookies).post("/api/v1/users/me/email-verification/code")
                .then().statusCode(200)
                .body("codePending", equalTo(true));
        String secondCode = awaitVerificationCode("verify.resend@example.test", 2);

        // First code was cancelled by the second one.
        write(cookies).body("""
                {"code":"%s"}
                """.formatted(firstCode)).post("/api/v1/users/me/email-verification/verify")
                .then().statusCode(400)
                .body("detail", equalTo("The code is invalid or has expired."));

        // Password change cancels pending code without auto-sending a new verification code.
        write(cookies).body("""
                {"currentPassword":"%s","newPassword":"%s"}
                """.formatted(PASSWORD, NEW_PASSWORD)).put("/api/v1/users/me/password")
                .then().statusCode(200);
        given().port(port).filter(cookies).get("/api/v1/users/me/email-verification")
                .then().statusCode(200)
                .body("codePending", equalTo(false));
        write(cookies).body("""
                {"code":"%s"}
                """.formatted(secondCode)).post("/api/v1/users/me/email-verification/verify")
                .then().statusCode(400)
                .body("detail", equalTo("The code is invalid or has expired."));

        // Request and verify, then change email -> un-verifies without auto-sending a code.
        clock.advance(Duration.ofSeconds(61));
        write(cookies).post("/api/v1/users/me/email-verification/code").then().statusCode(200);
        String thirdCode = awaitVerificationCode("verify.resend@example.test", 3);
        write(cookies).body("""
                {"code":"%s"}
                """.formatted(thirdCode)).post("/api/v1/users/me/email-verification/verify")
                .then().statusCode(200)
                .body("emailVerified", equalTo(true));

        write(cookies).body("""
                {"email":"verify.moved@example.test","currentPassword":"%s"}
                """.formatted(NEW_PASSWORD)).put("/api/v1/users/me/email")
                .then().statusCode(200)
                .body("emailVerified", equalTo(false));
        given().port(port).filter(cookies).get("/api/v1/users/me/email-verification")
                .then().statusCode(200)
                .body("emailVerified", equalTo(false))
                .body("codePending", equalTo(false));
    }

    @Test
    @Order(3)
    void locksVerificationAfterTenAccumulatedFailuresWithoutBlockingLogin() throws Exception {
        CookieFilter cookies = registerAndLogin("verify_lock", "Verify Lock", "verify.lock@example.test", PASSWORD);
        String code = awaitVerificationCode("verify.lock@example.test", 1);
        String wrong = code.equals("000000") ? "111111" : "000000";

        for (int attempt = 1; attempt <= 9; attempt++) {
            write(cookies).body("""
                    {"code":"%s"}
                    """.formatted(wrong)).post("/api/v1/users/me/email-verification/verify")
                    .then().statusCode(400)
                    .body("detail", equalTo("The code is invalid or has expired."));
        }

        // 10th accumulated failure triggers 15-minute lockout (429).
        write(cookies).body("""
                {"code":"%s"}
                """.formatted(wrong)).post("/api/v1/users/me/email-verification/verify")
                .then().statusCode(429)
                .header("Retry-After", notNullValue())
                .body("retryAfterSeconds", greaterThan(800));

        // Status reflects lockout, and sign-in STILL works normally.
        given().port(port).filter(cookies).get("/api/v1/users/me/email-verification")
                .then().statusCode(200)
                .body("lockedUntil", notNullValue())
                .body("lockedForSeconds", greaterThan(800));

        CookieFilter freshSession = new CookieFilter();
        write(freshSession).body("""
                {"email":"verify.lock@example.test","password":"%s"}
                """.formatted(PASSWORD)).post("/api/v1/auth/login")
                .then().statusCode(200);
        given().port(port).filter(freshSession).get("/api/v1/users/me")
                .then().statusCode(200);

        // Missing body / empty code also returns the uniform 400 once unlocked (re-login after 16m JWT expiry).
        clock.advance(Duration.ofMinutes(16));
        CookieFilter unlockedSession = new CookieFilter();
        write(unlockedSession).body("""
                {"email":"verify.lock@example.test","password":"%s"}
                """.formatted(PASSWORD)).post("/api/v1/auth/login")
                .then().statusCode(200);
        write(unlockedSession).body("""
                {"code":""}
                """).post("/api/v1/users/me/email-verification/verify")
                .then().statusCode(400)
                .body("detail", equalTo("The code is invalid or has expired."));
        given().port(port).filter(unlockedSession).get("/api/v1/users/me/email-verification")
                .then().statusCode(200)
                .body("lockedUntil", nullValue());
    }

    @Test
    @Order(4)
    void registrationStillSucceedsWhenMailpitIsStopped() {
        mailpit.stop();

        CookieFilter cookies = registerAndLogin("verify_down", "Verify Down", "verify.down@example.test", PASSWORD);
        given().port(port).filter(cookies).get("/api/v1/users/me")
                .then().statusCode(200)
                .body("emailVerified", equalTo(false));
    }

    private String mailpitBaseUrl() {
        return "http://%s:%d".formatted(mailpit.getHost(), mailpit.getMappedPort(8025));
    }

    private String awaitVerificationCode(String recipient, int expectedCount) throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
        while (System.nanoTime() < deadline) {
            JsonPath list = given().baseUri(mailpitBaseUrl()).get("/api/v1/messages")
                    .then().statusCode(200).extract().jsonPath();
            List<String> ids = list.getList(
                    "messages.findAll { it.Subject == 'Verify your Infracture email address' "
                            + "&& it.To.any { t -> t.Address == '" + recipient + "' } }.ID",
                    String.class);
            if (ids != null && ids.size() >= expectedCount) {
                // Mailpit returns newest messages first.
                JsonPath detail = given().baseUri(mailpitBaseUrl()).get("/api/v1/message/" + ids.getFirst())
                        .then().statusCode(200).extract().jsonPath();
                Matcher matcher = CODE_PATTERN.matcher(detail.getString("Text"));
                assertThat(matcher.find()).isTrue();
                return matcher.group(1);
            }
            Thread.sleep(100);
        }
        throw new AssertionError("Expected " + expectedCount + " verification emails for " + recipient);
    }

    private CookieFilter registerAndLogin(String username, String displayName, String email, String password) {
        CookieFilter cookies = new CookieFilter();
        write(cookies).body("""
                {"username":"%s","displayName":"%s","email":"%s","password":"%s"}
                """.formatted(username, displayName, email, password)).post("/api/v1/users")
                .then().statusCode(201)
                .body("emailVerified", equalTo(false));
        write(cookies).body("""
                {"email":"%s","password":"%s"}
                """.formatted(email, password)).post("/api/v1/auth/login")
                .then().statusCode(200);
        return cookies;
    }

    private RequestSpecification write(CookieFilter cookies) {
        given().port(port).filter(cookies).get("/api/v1/auth/csrf").then().statusCode(204);
        String csrf = cookies.getCookieStore().getCookies().stream()
                .filter(cookie -> cookie.getName().equals("XSRF-TOKEN"))
                .findFirst().orElseThrow().getValue();
        return given().port(port).filter(cookies).header("X-XSRF-TOKEN", csrf).contentType(ContentType.JSON);
    }
}
