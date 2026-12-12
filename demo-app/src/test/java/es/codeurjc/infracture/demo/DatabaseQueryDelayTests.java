package es.codeurjc.infracture.demo;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.micrometer.metrics.test.autoconfigure.AutoConfigureMetrics;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

@SpringBootTest(properties = {
        "APP_ROLE=http",
        "APP_MODE=DATABASE_CRUD",
        "COMPONENT_NAME=slow-db-api",
        "RESPONSE_DELAY_MS=0",
        "DATABASE_QUERY_DELAY_MS=150" })
@AutoConfigureMockMvc
@AutoConfigureMetrics
@Testcontainers
class DatabaseQueryDelayTests {

    @Container
    static final PostgreSQLContainer DATABASE = new PostgreSQLContainer("postgres:18.7-alpine");

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        registry.add("DATABASE_URL", () -> DATABASE.getJdbcUrl().substring("jdbc:".length()));
        registry.add("DATABASE_USER", DATABASE::getUsername);
        registry.add("DATABASE_PASSWORD", DATABASE::getPassword);
    }

    @Autowired
    private MockMvc mvc;

    @Test
    void delaysQueriesWithPgSleepWithoutDoubleCountingQueriesOrSlowingHealth() throws Exception {
        String before = scrape();
        double queriesBefore = PrometheusText.counter(before, "infracture_database_queries_total").orElseThrow();

        long startedNanos = System.nanoTime();
        mvc.perform(get("/items/1")).andExpect(status().isOk());
        long elapsedMs = (System.nanoTime() - startedNanos) / 1_000_000L;

        assertThat(elapsedMs).isGreaterThanOrEqualTo(130L);
        String after = scrape();
        assertThat(PrometheusText.counter(after, "infracture_database_queries_total")).hasValue(queriesBefore + 1.0);

        long healthStart = System.nanoTime();
        mvc.perform(get("/health")).andExpect(status().isOk());
        long healthMs = (System.nanoTime() - healthStart) / 1_000_000L;
        assertThat(healthMs).isLessThan(130L);
    }

    private String scrape() throws Exception {
        return mvc.perform(get("/metrics")).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
    }
}
