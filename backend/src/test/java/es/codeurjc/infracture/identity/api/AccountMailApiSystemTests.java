package es.codeurjc.infracture.identity.api;

import static io.restassured.RestAssured.given;
import static org.assertj.core.api.Assertions.assertThat;

import es.codeurjc.infracture.shared.TestDatabase;
import io.restassured.filter.cookie.CookieFilter;
import io.restassured.http.ContentType;
import io.restassured.path.json.JsonPath;
import io.restassured.specification.RequestSpecification;
import java.util.List;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestMethodOrder;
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
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class AccountMailApiSystemTests {

    static final String MAILPIT_IMAGE =
            "axllent/mailpit:v1.35.1@sha256:1f1a10999bb1ff72519f4d2693b1e08d878dd90f3beeb6abb5ecf1889f960721";
    private static final String PASSWORD = "A secure mail api password 2026!";
    private static final String NEW_PASSWORD = "Another mail api password 2027!";
    private static final String FINAL_PASSWORD = "Third mail api password 2028!";

    static final TestDatabase testDatabase = TestDatabase.create();

    @Container
    static final GenericContainer<?> mailpit = new GenericContainer<>(MAILPIT_IMAGE)
            .withExposedPorts(1025, 8025)
            .waitingFor(Wait.forHttp("/readyz").forPort(8025));

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        testDatabase.register(registry);
        // Override all seven mail properties so developer ../.env SMTP settings never leak into this suite.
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

    @Test
    @Order(1)
    void sendsMultipartBrandedWarningToMailpitAfterPasswordChangeWithoutLeakingPasswords() throws Exception {
        CookieFilter cookies = registerAndLogin("mailuser", "Mail User", "mailuser@example.test", PASSWORD);

        write(cookies).body("""
                {"currentPassword":"%s","newPassword":"%s"}
                """.formatted(PASSWORD, NEW_PASSWORD)).put("/api/v1/users/me/password")
                .then().statusCode(200);

        String messageId = awaitMessageIdFor("mailuser@example.test", "Your Infracture password was changed");
        JsonPath detail = given().baseUri(mailpitBaseUrl()).get("/api/v1/message/" + messageId)
                .then().statusCode(200).extract().jsonPath();

        assertThat(detail.getString("Subject")).isEqualTo("Your Infracture password was changed");
        assertThat(detail.getString("From.Address")).isEqualTo("no-reply@infracture.local");
        assertThat(detail.getString("From.Name")).isEqualTo("Infracture");

        String text = detail.getString("Text");
        String html = detail.getString("HTML");
        assertThat(text)
                .contains("Your password was changed")
                .contains("@mailuser")
                .contains("UTC")
                .contains("Signed out")
                .doesNotContain(PASSWORD)
                .doesNotContain(NEW_PASSWORD);
        assertThat(html)
                .contains("<!DOCTYPE html>")
                .contains("Infracture")
                .contains("Security notice")
                .contains("@mailuser")
                .contains("UTC")
                .doesNotContain(PASSWORD)
                .doesNotContain(NEW_PASSWORD);
    }

    @Test
    @Order(2)
    void passwordChangeStillSucceedsWhenMailpitIsStopped() {
        CookieFilter cookies = registerAndLogin("outageuser", "Outage User", "outage@example.test", PASSWORD);
        CookieFilter otherDevice = login("outage@example.test", PASSWORD);

        mailpit.stop();

        write(cookies).body("""
                {"currentPassword":"%s","newPassword":"%s"}
                """.formatted(PASSWORD, FINAL_PASSWORD)).put("/api/v1/users/me/password")
                .then().statusCode(200);

        given().port(port).filter(cookies).get("/api/v1/users/me").then().statusCode(200);
        given().port(port).filter(otherDevice).get("/api/v1/users/me").then().statusCode(401);
        given().port(port).filter(login("outage@example.test", FINAL_PASSWORD))
                .get("/api/v1/users/me").then().statusCode(200);
    }

    private String mailpitBaseUrl() {
        return "http://%s:%d".formatted(mailpit.getHost(), mailpit.getMappedPort(8025));
    }

    private String awaitMessageIdFor(String recipient, String subject) throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
        while (System.nanoTime() < deadline) {
            String id = findMessageIdFor(recipient, subject);
            if (id != null) {
                return id;
            }
            Thread.sleep(100);
        }
        throw new AssertionError("No Mailpit message arrived for " + recipient + " with subject " + subject);
    }

    private String findMessageIdFor(String recipient, String subject) {
        JsonPath messages = given().baseUri(mailpitBaseUrl()).get("/api/v1/messages")
                .then().statusCode(200).extract().jsonPath();
        List<String> ids = messages.getList(
                "messages.findAll { it.Subject == '" + subject
                        + "' && it.To.any { t -> t.Address == '" + recipient + "' } }.ID",
                String.class);
        return ids == null || ids.isEmpty() ? null : ids.getFirst();
    }

    private CookieFilter registerAndLogin(String username, String displayName, String email, String password) {
        CookieFilter cookies = new CookieFilter();
        write(cookies).body("""
                {"username":"%s","displayName":"%s","email":"%s","password":"%s"}
                """.formatted(username, displayName, email, password)).post("/api/v1/users")
                .then().statusCode(201);
        write(cookies).body("""
                {"email":"%s","password":"%s"}
                """.formatted(email, password)).post("/api/v1/auth/login")
                .then().statusCode(200);
        return cookies;
    }

    private CookieFilter login(String email, String password) {
        CookieFilter cookies = new CookieFilter();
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
