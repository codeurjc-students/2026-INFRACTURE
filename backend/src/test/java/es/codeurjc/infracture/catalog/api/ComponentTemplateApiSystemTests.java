package es.codeurjc.infracture.catalog.api;

import static io.restassured.RestAssured.given;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.equalTo;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.test.context.TestPropertySource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

import io.restassured.http.ContentType;

@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@TestPropertySource("classpath:admin-test.properties")
@Testcontainers
class ComponentTemplateApiSystemTests {

    @Container
    @ServiceConnection
    static final PostgreSQLContainer postgres = new PostgreSQLContainer("postgres:18.7-alpine");

    @LocalServerPort
    private int port;

    @Test
    void returnsSeededCatalogueThroughHttp() {
        given()
                .port(port)
                .when()
                .get("/api/v1/component-templates")
                .then()
                .log().ifValidationFails()
                .statusCode(200)
                .contentType(ContentType.JSON)
                .body("content.size()", equalTo(6))
                .body("page.number", equalTo(0))
                .body("page.size", equalTo(10))
                .body("page.totalElements", equalTo(6))
                .body("page.totalPages", equalTo(1))
                .body("content.key", contains(
                        "http-service",
                        "load-balancer",
                        "postgresql",
                        "rabbitmq",
                        "redis",
                        "worker"))
                .body("content[0].name", equalTo("HTTP Service"))
                .body("content[0].type", equalTo("HTTP_SERVICE"))
                .body("content[1].name", equalTo("Load Balancer"))
                .body("content[1].type", equalTo("LOAD_BALANCER"))
                .body("content[5].name", equalTo("Worker"))
                .body("content[5].type", equalTo("WORKER"));
    }

    @Test
    void describesTheContractAndInitialConfigurationOfEachTemplate() {
        given()
                .port(port)
                .queryParam("type", "HTTP_SERVICE")
                .when()
                .get("/api/v1/component-templates")
                .then()
                .statusCode(200)
                .body("content[0].contract.version", equalTo(2))
                .body("content[0].contract.profiles[0].name", equalTo("STATELESS"))
                .body("content[0].contract.profiles[0].parameters[0].name", equalTo("responseDelayMs"))
                .body("content[0].contract.profiles[0].parameters[0].label", equalTo("Response delay"))
                .body("content[0].contract.profiles[0].parameters[0].unit", equalTo("ms"))
                .body("content[0].contract.profiles[0].parameters[0].min", equalTo(0))
                .body("content[0].contract.profiles[0].parameters[0].max", equalTo(5000))
                .body("content[0].contract.profiles[0].parameters[0].defaultValue", equalTo(0))
                .body("content[0].contract.profiles[0].parameters.name", contains(
                        "responseDelayMs", "responseJitterMs", "maxConcurrentRequests", "errorRatePercent"))
                .body("content[0].contract.profiles[0].capabilities", contains("HTTP"))
                .body("content[0].contract.profiles[2].name", equalTo("CACHE_ASIDE"))
                .body("content[0].contract.profiles[2].parameters.name", contains(
                        "responseDelayMs", "responseJitterMs", "maxConcurrentRequests", "errorRatePercent",
                        "cacheTtlSeconds"))
                .body("content[0].contract.profiles[2].ports[0].name", equalTo("cache"))
                .body("content[0].contract.profiles[2].ports[0].label", equalTo("Cache"))
                .body("content[0].contract.profiles[2].ports[0].accepts", contains("KEY_VALUE"))
                .body("content[0].contract.profiles[2].ports[0].min", equalTo(1))
                .body("content[0].contract.profiles[2].ports[0].max", equalTo(1))
                .body("content[0].contract.profiles[2].ports[0].forwardsCapabilities", equalTo(false))
                .body("content[0].contract.profiles[4].name", equalTo("DOWNSTREAM_HTTP"))
                .body("content[0].contract.profiles[4].ports[0].forwardsCapabilities", equalTo(true))
                .body("content[0].initialConfiguration.profile", equalTo("STATELESS"))
                .body("content[0].initialConfiguration.parameters.responseDelayMs", equalTo(0))
                .body("content[0].initialConfiguration.parameters.responseJitterMs", equalTo(0))
                .body("content[0].initialConfiguration.parameters.maxConcurrentRequests", equalTo(20))
                .body("content[0].initialConfiguration.parameters.errorRatePercent", equalTo(0));

        given()
                .port(port)
                .queryParam("type", "LOAD_BALANCER")
                .when()
                .get("/api/v1/component-templates")
                .then()
                .statusCode(200)
                .body("content[0].key", equalTo("load-balancer"))
                .body("content[0].contract.version", equalTo(1))
                .body("content[0].contract.profiles.name", contains("ROUND_ROBIN", "LEAST_CONNECTIONS"))
                .body("content[0].contract.profiles[0].ports[0].name", equalTo("backends"))
                .body("content[0].contract.profiles[0].ports[0].min", equalTo(1))
                .body("content[0].contract.profiles[0].ports[0].max", equalTo(10))
                .body("content[0].contract.profiles[0].ports[0].forwardsCapabilities", equalTo(true))
                .body("content[0].initialConfiguration.profile", equalTo("ROUND_ROBIN"))
                .body("content[0].initialConfiguration.parameters.healthCheckIntervalMs", equalTo(2000))
                .body("content[0].initialConfiguration.parameters.unhealthyThreshold", equalTo(2))
                .body("content[0].initialConfiguration.parameters.healthyThreshold", equalTo(2));

        given()
                .port(port)
                .queryParam("type", "LOAD_GENERATOR")
                .when()
                .get("/api/v1/component-templates")
                .then()
                .statusCode(400);
    }

    @Test
    void returnsEmptyPageWhenNameAndTypeDoNotMatchTogether() {
        given()
                .port(port)
                .queryParam("q", "redis")
                .queryParam("type", "WORKER")
                .queryParam("size", 1)
                .when()
                .get("/api/v1/component-templates")
                .then()
                .statusCode(200)
                .body("content.size()", equalTo(0))
                .body("page.number", equalTo(0))
                .body("page.size", equalTo(1))
                .body("page.totalElements", equalTo(0))
                .body("page.totalPages", equalTo(0));
    }

    @ParameterizedTest
    @CsvSource({
            "page, -1",
            "page, abc",
            "size, 0",
            "size, 101",
            "type, UNSUPPORTED"
    })
    void rejectsInvalidQueryParameters(String parameter, String value) {
        given()
                .port(port)
                .queryParam(parameter, value)
                .when()
                .get("/api/v1/component-templates")
                .then()
                .statusCode(400);
    }

    @Test
    void returnsEmptyHighPageWithFilteredTotals() {
        given()
                .port(port)
                .queryParam("page", 10001)
                .queryParam("q", "redis")
                .queryParam("type", "REDIS")
                .when()
                .get("/api/v1/component-templates")
                .then()
                .log().ifValidationFails()
                .statusCode(200)
                .body("content.size()", equalTo(0))
                .body("page.number", equalTo(10001))
                .body("page.size", equalTo(10))
                .body("page.totalElements", equalTo(1))
                .body("page.totalPages", equalTo(1));
    }
}
