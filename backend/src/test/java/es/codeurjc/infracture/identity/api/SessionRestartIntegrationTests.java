package es.codeurjc.infracture.identity.api;

import static io.restassured.RestAssured.given;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.equalTo;

import es.codeurjc.infracture.InfractureBackendApplication;
import es.codeurjc.infracture.shared.TestDatabase;
import io.restassured.filter.cookie.CookieFilter;
import io.restassured.http.ContentType;
import io.restassured.specification.RequestSpecification;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;

class SessionRestartIntegrationTests {

    private static final String PASSWORD = "A secure restart password 2026!";
    private static final String NEW_PASSWORD = "A renewed restart password 2027!";
    private static final String ADMIN_EMAIL = "admin@example.com";
    private static final String ADMIN_PASSWORD = "A secure initial admin 2026!";

    static final TestDatabase testDatabase = TestDatabase.create();

    @TempDir
    Path tempDir;

    @Test
    void keepsActiveSessionsEnforcesRevocationsAcrossRestartAndSignsOutAfterKeyReplacement() throws Exception {
        Path keyFile = tempDir.resolve("jwt-signing.key");
        CookieFilter kept = new CookieFilter();
        CookieFilter revokedOld;
        CookieFilter revokedCurrent = new CookieFilter();
        CookieFilter deactivated = new CookieFilter();

        try (ConfigurableApplicationContext beforeRestart = startBackend(keyFile)) {
            int port = portOf(beforeRestart);

            registerAndLogin(port, kept, "kept_user", "kept@example.test");
            registerAndLogin(port, revokedCurrent, "revoked_user", "revoked@example.test");
            revokedOld = copyCookies(revokedCurrent);
            write(port, revokedCurrent, csrf(port, revokedCurrent))
                    .body("""
                            {"currentPassword":"%s","newPassword":"%s"}
                            """.formatted(PASSWORD, NEW_PASSWORD))
                    .put("/api/v1/users/me/password")
                    .then().statusCode(200);

            long deactivatedId = registerAndLogin(port, deactivated, "inactive_user", "inactive@example.test");
            CookieFilter admin = new CookieFilter();
            write(port, admin, csrf(port, admin))
                    .body("""
                            {"email":"%s","password":"%s"}
                            """.formatted(ADMIN_EMAIL, ADMIN_PASSWORD))
                    .post("/api/v1/auth/login")
                    .then().statusCode(200);
            write(port, admin, csrf(port, admin))
                    .post("/api/v1/admin/users/" + deactivatedId + "/deactivate")
                    .then().statusCode(200);
        }

        // Restart with the same PostgreSQL database and signing key file.
        try (ConfigurableApplicationContext afterRestart = startBackend(keyFile)) {
            int port = portOf(afterRestart);

            given().port(port).filter(kept).get("/api/v1/users/me")
                    .then().statusCode(200).body("username", equalTo("kept_user"));
            write(port, kept, csrf(port, kept)).post("/api/v1/auth/refresh").then().statusCode(200);
            given().port(port).filter(kept).get("/api/v1/users/me")
                    .then().statusCode(200).body("username", equalTo("kept_user"));

            given().port(port).filter(revokedCurrent).get("/api/v1/users/me")
                    .then().statusCode(200).body("username", equalTo("revoked_user"));

            given().port(port).filter(revokedOld).get("/api/v1/users/me").then().statusCode(401);
            write(port, revokedOld, csrf(port, revokedOld)).post("/api/v1/auth/refresh").then().statusCode(401);

            given().port(port).filter(deactivated).get("/api/v1/users/me").then().statusCode(401);
            write(port, deactivated, csrf(port, deactivated)).post("/api/v1/auth/refresh").then().statusCode(401);
        }

        // Replacing the signing key and restarting signs every existing session out.
        Files.delete(keyFile);
        try (ConfigurableApplicationContext afterKeyReplacement = startBackend(keyFile)) {
            int port = portOf(afterKeyReplacement);

            given().port(port).filter(kept).get("/api/v1/users/me").then().statusCode(401);
            write(port, kept, csrf(port, kept)).post("/api/v1/auth/refresh").then().statusCode(401);
            given().port(port).filter(revokedCurrent).get("/api/v1/users/me").then().statusCode(401);

            write(port, kept, csrf(port, kept))
                    .body("""
                            {"email":"kept@example.test","password":"%s"}
                            """.formatted(PASSWORD))
                    .post("/api/v1/auth/login")
                    .then().statusCode(200);
            given().port(port).filter(kept).get("/api/v1/users/me")
                    .then().statusCode(200).body("username", equalTo("kept_user"));
        }
    }

    @Test
    void stopsStartupWhenTheSigningKeyFileIsDamaged() throws Exception {
        Path keyFile = tempDir.resolve("damaged-jwt-signing.key");
        Files.writeString(keyFile, "damaged-key-content", StandardCharsets.UTF_8);

        assertThatThrownBy(() -> startBackend(keyFile))
                .hasRootCauseInstanceOf(IllegalStateException.class)
                .hasRootCauseMessage("JWT signing key file is damaged: " + keyFile);
        assertThat(Files.readString(keyFile, StandardCharsets.UTF_8)).isEqualTo("damaged-key-content");
    }

    private ConfigurableApplicationContext startBackend(Path keyFile) {
        return new SpringApplicationBuilder(InfractureBackendApplication.class)
                .run(
                        "--server.port=0",
                        "--spring.config.import=classpath:admin-test.properties",
                        "--spring.datasource.url=" + testDatabase.url(),
                        "--spring.datasource.username=" + testDatabase.username(),
                        "--spring.datasource.password=" + testDatabase.password(),
                        "--infracture.security.jwt.signing-key-path=" + keyFile,
                        "--infracture.execution.reconciler.enabled=false");
    }

    private static int portOf(ConfigurableApplicationContext context) {
        return Integer.parseInt(context.getEnvironment().getProperty("local.server.port"));
    }

    private static long registerAndLogin(int port, CookieFilter cookies, String username, String email) {
        String csrf = csrf(port, cookies);
        long id = write(port, cookies, csrf)
                .body("""
                        {"username":"%s","displayName":"Restart User","email":"%s","password":"%s"}
                        """.formatted(username, email, PASSWORD))
                .post("/api/v1/users")
                .then().statusCode(201).extract().jsonPath().getLong("id");
        write(port, cookies, csrf)
                .body("""
                        {"email":"%s","password":"%s"}
                        """.formatted(email, PASSWORD))
                .post("/api/v1/auth/login")
                .then().statusCode(200);
        return id;
    }

    private static CookieFilter copyCookies(CookieFilter source) {
        CookieFilter copy = new CookieFilter();
        source.getCookieStore().getCookies().forEach(cookie -> copy.getCookieStore().addCookie(cookie));
        return copy;
    }

    private static String csrf(int port, CookieFilter cookies) {
        given().port(port).filter(cookies).get("/api/v1/auth/csrf").then().statusCode(204);
        return cookies.getCookieStore().getCookies().stream()
                .filter(cookie -> cookie.getName().equals("XSRF-TOKEN"))
                .findFirst().orElseThrow().getValue();
    }

    private static RequestSpecification write(int port, CookieFilter cookies, String csrf) {
        return given().port(port).filter(cookies).header("X-XSRF-TOKEN", csrf).contentType(ContentType.JSON);
    }
}
