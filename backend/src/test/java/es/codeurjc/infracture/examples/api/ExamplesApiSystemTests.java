package es.codeurjc.infracture.examples.api;

import static io.restassured.RestAssured.given;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.equalTo;
import static org.hamcrest.Matchers.hasItems;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.startsWith;

import es.codeurjc.infracture.project.api.ApiSession;
import es.codeurjc.infracture.shared.TestDatabase;
import io.restassured.path.json.JsonPath;
import org.junit.jupiter.api.Test;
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

// The application starts with the examples on, as configured. Every other API suite starts with them off.
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@TestPropertySource(locations = "classpath:admin-test.properties", properties = {
        "infracture.examples=load", "infracture.examples.password=" + ExamplesApiSystemTests.PASSWORD })
@Testcontainers
class ExamplesApiSystemTests {

    static final String PASSWORD = "An example password 2026!";

    static final TestDatabase testDatabase = TestDatabase.create();

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        testDatabase.register(registry);
    }

    @Container
    static final GenericContainer<?> rustfs = new GenericContainer<>("rustfs/rustfs:1.0.6")
            .withEnv("RUSTFS_ACCESS_KEY", "examples-api-test")
            .withEnv("RUSTFS_SECRET_KEY", "examples-api-test-secret")
            .withExposedPorts(9000)
            .waitingFor(Wait.forHttp("/health").forPort(9000));

    @DynamicPropertySource
    static void storage(DynamicPropertyRegistry registry) {
        registry.add("infracture.storage.endpoint",
                () -> "http://%s:%d".formatted(rustfs.getHost(), rustfs.getMappedPort(9000)));
        registry.add("infracture.storage.access-key", () -> "examples-api-test");
        registry.add("infracture.storage.secret-key", () -> "examples-api-test-secret");
    }

    @LocalServerPort
    private int port;

    @Test
    void visitorsBrowsePublicExamplesWithTheirImagesAndGraphs() {
        JsonPath firstPage = given().port(port).get("/api/v1/public/projects").then().statusCode(200)
                .body("content", hasSize(10))
                .body("content[0].name", equalTo("Hello HTTP"))
                .body("page.totalElements", equalTo(12)).extract().jsonPath();
        given().port(port).get("/api/v1/public/projects?page=1").then().statusCode(200).body("content", hasSize(2));
        given().port(port).get(firstPage.getString("content[0].coverUrl")).then().statusCode(200)
                .contentType("image/svg+xml");
        given().port(port).get("/api/v1/public/users/marta/avatar").then().statusCode(200).contentType("image/png");

        int complete = firstPage.getInt("content.find { it.name == 'Complete platform' }.id");
        String scenarios = "/api/v1/public/projects/" + complete + "/scenarios";
        int scenario = given().port(port).get(scenarios).then().statusCode(200).extract().path("content[0].id");
        given().port(port).get(scenarios + "/" + scenario + "/graph").then().statusCode(200)
                .body("components", hasSize(8))
                .body("components.type", hasItems("HTTP_SERVICE", "WORKER", "POSTGRESQL", "REDIS", "RABBITMQ",
                        "LOAD_BALANCER"))
                .body("workload.profile", equalTo("TASK_PRODUCER"));
    }

    @Test
    void theOwnerFindsRunnableScenariosAndNoExperimentWasStarted() {
        ApiSession marta = ApiSession.login(port, "marta@example.com", PASSWORD);
        marta.read().get("/api/v1/users/me").then().statusCode(200).body("avatarUrl", startsWith("/api/v1/"));
        JsonPath projects = marta.read().get("/api/v1/projects").then().statusCode(200)
                .body("page.totalElements", equalTo(11)).extract().jsonPath();
        int loadLab = projects.getInt("content.find { it.name == 'Load lab' }.id");
        String scenarios = "/api/v1/projects/" + loadLab + "/scenarios";
        int scenario = marta.read().get(scenarios).then().statusCode(200)
                .body("page.totalElements", equalTo(11)).extract().path("content[0].id");

        marta.read().get(scenarios + "/" + scenario + "/graph").then().statusCode(200).body("issues", hasSize(0));
        assertThat(marta.read().get(scenarios + "/" + scenario + "/executions/current").statusCode()).isEqualTo(204);
        marta.read().get("/api/v1/executions").then().statusCode(200).body("page.totalElements", equalTo(0));

        ApiSession iker = ApiSession.login(port, "iker@example.com", PASSWORD);
        iker.read().get("/api/v1/projects/" + loadLab).then().statusCode(404);
        iker.read().get("/api/v1/executions").then().statusCode(200).body("page.totalElements", equalTo(0));
        given().port(port).get("/api/v1/public/projects/" + loadLab).then().statusCode(404);
    }
}
