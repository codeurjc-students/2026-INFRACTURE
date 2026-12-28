package es.codeurjc.infracture.identity.api;

import static io.restassured.RestAssured.given;
import static org.assertj.core.api.Assertions.assertThat;

import es.codeurjc.infracture.shared.TestDatabase;
import io.restassured.filter.cookie.CookieFilter;
import io.restassured.http.ContentType;
import io.restassured.specification.RequestSpecification;
import java.io.IOException;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;

// Proves that a slow/stalled SMTP server that accepts TCP connections without answering never blocks PUT /password.
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@TestPropertySource("classpath:admin-test.properties")
class AccountMailNonBlockingApiSystemTests {

    private static final String PASSWORD = "A secure nonblocking password 2026!";
    private static final String NEW_PASSWORD = "Another nonblocking password 2027!";

    static final TestDatabase testDatabase = TestDatabase.create();
    private static final ServerSocket hangingSmtp = startHangingServer();
    private static final CountDownLatch firstConnectionReceived = new CountDownLatch(1);
    private static final CountDownLatch secondConnectionReceived = new CountDownLatch(2);
    private static final CountDownLatch thirdConnectionReceived = new CountDownLatch(3);
    private static final List<Socket> acceptedSockets = new CopyOnWriteArrayList<>();

    private static ServerSocket startHangingServer() {
        try {
            ServerSocket server = new ServerSocket(0, 10, InetAddress.getLoopbackAddress());
            Thread.ofVirtual().start(() -> {
                while (!server.isClosed()) {
                    try {
                        Socket client = server.accept();
                        acceptedSockets.add(client);
                        firstConnectionReceived.countDown();
                        secondConnectionReceived.countDown();
                        thirdConnectionReceived.countDown();
                    } catch (IOException ignored) {
                        // Server closed in @AfterAll.
                    }
                }
            });
            return server;
        } catch (IOException exception) {
            throw new IllegalStateException("Could not start hanging SMTP socket", exception);
        }
    }

    @AfterAll
    static void closeHangingServer() {
        for (Socket socket : acceptedSockets) {
            try {
                socket.close();
            } catch (IOException ignored) {
                // Best-effort cleanup.
            }
        }
        try {
            hangingSmtp.close();
        } catch (IOException ignored) {
            // Best-effort cleanup.
        }
    }

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        testDatabase.register(registry);
        registry.add("infracture.mail.host", () -> "127.0.0.1");
        registry.add("infracture.mail.port", hangingSmtp::getLocalPort);
        registry.add("infracture.mail.encryption", () -> "none");
        registry.add("infracture.mail.username", () -> "");
        registry.add("infracture.mail.password", () -> "");
        registry.add("infracture.mail.from", () -> "no-reply@infracture.local");
        registry.add("infracture.mail.from-name", () -> "Infracture");
    }

    @LocalServerPort
    private int port;

    @Test
    void registrationAndPasswordChangeReturnQuicklyEvenWhenSmtpServerAcceptsAndNeverReplies() throws Exception {
        CookieFilter cookies = new CookieFilter();
        long registerStarted = System.nanoTime();
        write(cookies).body("""
                {"username":"stalled","displayName":"Stalled Mail","email":"stalled@example.test","password":"%s"}
                """.formatted(PASSWORD)).post("/api/v1/users").then().statusCode(201);
        long registerElapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - registerStarted);
        assertThat(registerElapsedMs).isLessThan(5_000L);
        assertThat(firstConnectionReceived.await(5, TimeUnit.SECONDS)).isTrue();

        write(cookies).body("""
                {"email":"stalled@example.test","password":"%s"}
                """.formatted(PASSWORD)).post("/api/v1/auth/login").then().statusCode(200);

        long startedNanos = System.nanoTime();
        write(cookies).body("""
                {"currentPassword":"%s","newPassword":"%s"}
                """.formatted(PASSWORD, NEW_PASSWORD)).put("/api/v1/users/me/password")
                .then().statusCode(200);
        long elapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startedNanos);

        // The SMTP read timeout is 30 s; returning well under 5 s proves delivery runs off the HTTP request thread.
        assertThat(elapsedMs).isLessThan(5_000L);
        assertThat(secondConnectionReceived.await(5, TimeUnit.SECONDS)).isTrue();

        long emailChangeStarted = System.nanoTime();
        write(cookies).body("""
                {"email":"stalled.new@example.test","currentPassword":"%s"}
                """.formatted(NEW_PASSWORD)).post("/api/v1/users/me/email-change")
                .then().statusCode(200);
        long emailChangeElapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - emailChangeStarted);
        assertThat(emailChangeElapsedMs).isLessThan(5_000L);
        assertThat(thirdConnectionReceived.await(5, TimeUnit.SECONDS)).isTrue();
    }

    private RequestSpecification write(CookieFilter cookies) {
        given().port(port).filter(cookies).get("/api/v1/auth/csrf").then().statusCode(204);
        String csrf = cookies.getCookieStore().getCookies().stream()
                .filter(cookie -> cookie.getName().equals("XSRF-TOKEN"))
                .findFirst().orElseThrow().getValue();
        return given().port(port).filter(cookies).header("X-XSRF-TOKEN", csrf).contentType(ContentType.JSON);
    }
}
