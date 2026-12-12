package es.codeurjc.infracture.catalog.api;

import static io.restassured.RestAssured.given;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.equalTo;

import es.codeurjc.infracture.project.api.ApiSession;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.test.context.TestPropertySource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@TestPropertySource("classpath:admin-test.properties")
@Testcontainers
class WorkloadProfileApiSystemTests {

    @Container
    @ServiceConnection
    static final PostgreSQLContainer postgres = new PostgreSQLContainer("postgres:18.7-alpine");

    @LocalServerPort
    private int port;

    @Test
    void listsTheLoadProfilesWithTheLimitsTheValidatorApplies() {
        ApiSession.signUp(port).read().get("/api/v1/workload-profiles").then()
                .statusCode(200)
                .body("name", contains("CONSTANT_HTTP", "REPEATED_READ", "WEIGHTED_CRUD", "TASK_PRODUCER"))
                .body("[0].version", equalTo(1))
                .body("[0].parameters.name", contains("requestsPerSecond", "virtualUsers", "durationSeconds"))
                .body("[0].parameters.min", contains(1, 1, 10))
                .body("[0].parameters.max", contains(50, 20, 600))
                .body("[0].seed.name", equalTo("seed"))
                .body("[0].seed.min", equalTo(0))
                .body("[0].seed.max", equalTo(Integer.MAX_VALUE))
                .body("[0].requires", equalTo(List.of("HTTP")))
                .body("[0].initialParameters.requestsPerSecond", equalTo(5))
                .body("[0].initialParameters.virtualUsers", equalTo(2))
                .body("[0].initialParameters.durationSeconds", equalTo(60))
                .body("[0].parameterSums", equalTo(List.of()))
                .body("[1].version", equalTo(2))
                .body("[1].parameters.name",
                        contains("requestsPerSecond", "virtualUsers", "durationSeconds", "datasetSize"))
                .body("[1].parameters.min", contains(1, 1, 10, 1))
                .body("[1].parameters.max", contains(50, 20, 600, 1000))
                .body("[1].seed.name", equalTo("seed"))
                .body("[1].seed.min", equalTo(0))
                .body("[1].seed.max", equalTo(Integer.MAX_VALUE))
                .body("[1].requires", equalTo(List.of("HTTP", "RESOURCE_READ")))
                .body("[1].initialParameters.requestsPerSecond", equalTo(5))
                .body("[1].initialParameters.virtualUsers", equalTo(2))
                .body("[1].initialParameters.durationSeconds", equalTo(60))
                .body("[1].initialParameters.datasetSize", equalTo(10))
                .body("[1].parameterSums", equalTo(List.of()))
                .body("[2].version", equalTo(2))
                .body("[2].parameters.name", contains("requestsPerSecond", "virtualUsers", "durationSeconds",
                        "datasetSize", "readWeight", "createWeight", "updateWeight"))
                .body("[2].parameters.min", contains(1, 1, 10, 1, 0, 0, 0))
                .body("[2].parameters.max", contains(50, 20, 600, 1000, 100, 100, 100))
                .body("[2].seed.name", equalTo("seed"))
                .body("[2].requires", equalTo(List.of("HTTP", "RESOURCE_READ", "RESOURCE_WRITE")))
                .body("[2].initialParameters.datasetSize", equalTo(10))
                .body("[2].initialParameters.readWeight", equalTo(60))
                .body("[2].initialParameters.createWeight", equalTo(20))
                .body("[2].initialParameters.updateWeight", equalTo(20))
                .body("[2].parameterSums[0].fields", contains("readWeight", "createWeight", "updateWeight"))
                .body("[2].parameterSums[0].target", equalTo(100))
                .body("[3].version", equalTo(1))
                .body("[3].parameters.name", contains("requestsPerSecond", "virtualUsers", "durationSeconds"))
                .body("[3].parameters.min", contains(1, 1, 10))
                .body("[3].parameters.max", contains(50, 20, 600))
                .body("[3].seed.name", equalTo("seed"))
                .body("[3].seed.min", equalTo(0))
                .body("[3].seed.max", equalTo(Integer.MAX_VALUE))
                .body("[3].requires", equalTo(List.of("HTTP", "TASK_CREATE")))
                .body("[3].initialParameters.requestsPerSecond", equalTo(5))
                .body("[3].initialParameters.virtualUsers", equalTo(2))
                .body("[3].initialParameters.durationSeconds", equalTo(60))
                .body("[3].parameterSums", equalTo(List.of()));
    }

    @Test
    void asksForASession() {
        given().port(port).get("/api/v1/workload-profiles").then().statusCode(401);
    }
}
